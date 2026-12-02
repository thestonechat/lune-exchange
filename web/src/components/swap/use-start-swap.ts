import { explorerUrlOf } from "@lune-exchange/shared/chains";
import type { DepositProviderId, Order, OrderStatus, Quote, QuoteRequest, QuoteSet, RefundType, WalletProviderId } from "@lune-exchange/shared/contracts/quote";
import type { WalletSwap, WalletSwapRequest } from "@lune-exchange/shared/contracts/wallet";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, api, isApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { queryKeys } from "@/lib/queries";
import { movedAgainst } from "@/lib/quote-math";
import { type RecentOrder, recentHref, rememberOrder } from "@/lib/recent";
import type { RefundPlan } from "@/lib/refund";
import { walletSwapIdOf } from "@/lib/route";
import { preloadOrderScreens } from "../lazy";
import { type EvmSwapStep, signAndSend, swapFromEvmWallet, walletErrorMessage } from "../wallet/wallet-store";
import { needsWallet, type QuoteView } from "./use-quote";
import type { SwapDraft } from "./use-swap-draft";

/** An order just made, as its first status: shown at once, before the first status poll. */
const awaiting = (order: Order): OrderStatus => ({
  state: "awaiting_deposit",
  order,
  updatedAt: new Date().toISOString(),
  deposited: null,
  delivered: null,
  refunded: null,
  refundReason: null,
  depositTxs: [],
  deliveryTxs: [],
  explorerUrl: explorerUrlOf(order.deposit.address, order.deposit.memo),
});

const failure = (error: unknown, viaWallet: boolean) =>
  isApiError(error)
    ? error
    : new ApiError(
        0,
        "internal",
        viaWallet
          ? walletErrorMessage(error, "Your wallet couldn't send the swap. Try again.")
          : "Couldn't start the swap. Check your connection and try again.",
      );

type DepositBody = QuoteRequest & { recipient: string; refund: NonNullable<RefundPlan>; provider: DepositProviderId; chain: string };

/**
 * A key made here for this one order takes its refund: on NEAR Intents into the key's Intents account, on Relay to the
 * key's address on `chain` (the chain sent from).
 */
async function newKey(provider: DepositProviderId, chain: string): Promise<{ secret: string; refundTo: string; refundType: RefundType }> {
  if (provider === "relay") {
    const { newOriginRefundKey } = await import("@/lib/origin-refund-key");
    const key = await newOriginRefundKey(chain);
    return { secret: key.secret, refundTo: key.address, refundType: "origin_chain" };
  }
  const { newRefundKey } = await import("@/lib/refund-key");
  const key = await newRefundKey();
  return { secret: key.secret, refundTo: key.account, refundType: "intents" };
}

/** The same address, an EVM one in any letter case. */
const sameAddress = (a: string, b: string) => a === b || (/^0x[0-9a-f]{40}$/i.test(a) && a.toLowerCase() === b.toLowerCase());

/**
 * Makes the order. Without a wallet on the chain sent from, a key made here for this order alone takes the refund: it is
 * kept in this browser and returned as the link's fragment (`#rk=…`).
 */
async function makeOrder({ refund, chain, ...body }: DepositBody): Promise<{ order: Order; fragment: string }> {
  if (refund.type === "origin_chain") return { order: await api.createOrder({ ...body, refundTo: refund.address, refundType: "origin_chain" }), fragment: "" };
  const [key, link] = await Promise.all([newKey(body.provider, chain), import("@/lib/refund-link")]);
  const order = await api.createOrder({ ...body, refundTo: key.refundTo, refundType: key.refundType });
  if (!sameAddress(order.refundTo, key.refundTo) || order.refundType !== key.refundType)
    throw new ApiError(0, "internal", "Something went wrong. Try again in a moment.");
  link.storeRefundKey(order.id, key.secret);
  return { order, fragment: link.keyFragment(key.secret) };
}

type WalletBody = WalletSwapRequest & { provider: WalletProviderId };

/**
 * Gets the swap's transaction(s) for a fresh quote, has the connected wallet sign and send them, and names the swap by
 * what its status follows: the provider's tracking id, else the transaction. A Jupiter swap keeps its older link (its
 * signature and last valid block). A fresh quote that pays out less than `seen` (the one on screen) isn't signed: it
 * goes to `onMoved`, for the user to check first.
 */
async function signSwap(
  body: WalletBody,
  seen: Quote | undefined,
  onMoved: (fresh: Quote) => void,
  onStep: (step: EvmSwapStep) => void,
): Promise<{ swap: WalletSwap; id: string; until: number | null }> {
  const swap = await api.walletSwap(body);
  if (seen && movedAgainst(seen, swap.quote)) {
    onMoved(swap.quote);
    throw new ApiError(0, "internal", "The price changed. Check the new price and press Swap again.");
  }
  const chain = swap.quote.send.token.chain.id;
  if (swap.kind === "solana") {
    const sig = await signAndSend(swap.transaction);
    if (body.provider === "jupiter") return { swap, id: sig, until: swap.lastValidBlockHeight };
    return { swap, id: walletSwapIdOf(body.provider, chain, swap.track ?? sig), until: null };
  }
  const hash = await swapFromEvmWallet(swap, onStep);
  return { swap, id: walletSwapIdOf(body.provider, chain, swap.track ?? hash), until: null };
}

/** What the button says while the wallet works through an EVM swap. */
const STEP: Record<EvmSwapStep, (symbol: string) => string> = {
  approve: (symbol) => `Approve ${symbol} in your wallet`,
  approving: (symbol) => `Approving ${symbol}…`,
  swap: () => "Confirm the swap in your wallet",
};

/**
 * What Swap does, by the best quote's flow. A deposit (NEAR Intents, Relay): make the order (a firm quote and its
 * deposit address) and open it, its refund key (if any) in the link's fragment, which never reaches a server. A wallet
 * swap: get the swap's transaction(s) for a fresh quote, have the wallet sign and send them, and follow the swap.
 */
export function useStartSwap(draft: SwapDraft, quote: QuoteView, go: (href: string) => void) {
  const qc = useQueryClient();
  const seen = quote.data?.receive.amount ?? null;
  const [step, setStep] = useState<EvmSwapStep | null>(null);
  const remember = (entry: Pick<RecentOrder, "id" | "memo" | "wallet" | "until">, made: Pick<Order, "send" | "receive">, fragment = "") => {
    rememberOrder({ ...entry, send: formatMoney(made.send), receive: formatMoney(made.receive), createdAt: Date.now(), seenReceive: seen });
    go(`${recentHref(entry)}${fragment}`);
  };

  const deposit = useMutation({
    mutationFn: makeOrder,
    onMutate: preloadOrderScreens,
    onSuccess: ({ order, fragment }) => {
      qc.setQueryData(queryKeys.order(order.id), awaiting(order));
      remember({ id: order.id, memo: order.deposit.memo, wallet: false, until: null }, order, fragment);
    },
  });

  const best = quote.data;
  // A fresh quote that moved against the one on screen takes its place there, so the next press compares with it; then
  // the set is asked again, as another one may now be the best.
  const showFresh = (fresh: Quote) => {
    const key = queryKeys.quote(draft.request);
    qc.setQueryData<QuoteSet>(key, (set) => (set ? { ...set, quotes: set.quotes.map((q) => (q.provider === fresh.provider ? fresh : q)) } : set));
    void qc.invalidateQueries({ queryKey: key });
  };
  const wallet = useMutation({
    mutationFn: (body: WalletBody) => signSwap(body, best, showFresh, setStep),
    onMutate: () => {
      setStep(null);
      preloadOrderScreens();
    },
    onSuccess: ({ swap, id, until }) => remember({ id, memo: null, wallet: true, until }, swap.quote),
  });

  const viaWallet = !!best && needsWallet(best);
  const { request, recipient, refund, owner, from } = draft;
  // The API offers each flow only on its own providers.
  const depositBody: DepositBody | null =
    best && !viaWallet && request && refund && from
      ? { ...request, recipient, refund, provider: best.provider as DepositProviderId, chain: from.chain.id }
      : null;
  const walletBody: WalletBody | null =
    best && viaWallet && request && owner
      ? { provider: best.provider as WalletProviderId, from: request.from, to: request.to, amount: request.amount, owner, recipient }
      : null;
  const active = viaWallet ? wallet : deposit;
  // A refusal answers what was sent: it goes away as soon as the swap on screen is a different one.
  const current = active.error && JSON.stringify(active.variables) === JSON.stringify(viaWallet ? walletBody : depositBody);
  const symbol = best?.send.token.symbol ?? "";

  return {
    start: () => {
      if (walletBody) wallet.mutate(walletBody);
      else if (depositBody) deposit.mutate(depositBody);
    },
    /** What the button says while a swap starts; null when none is starting. */
    pending: deposit.isPending ? "Getting your deposit address…" : wallet.isPending ? (step ? STEP[step](symbol) : "Confirm in your wallet…") : null,
    viaWallet,
    error: current ? failure(active.error, viaWallet) : null,
  };
}
