import { isAddress } from "@lune-exchange/shared/chains";
import type { OrderStatus } from "@lune-exchange/shared/contracts/quote";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, api, isApiError } from "@/lib/api";
import { keyFor, type RefundRefusal, refundAmounts, signRefund } from "@/lib/origin-refund-key";
import { queries, queryKeys } from "@/lib/queries";
import { walletOn } from "@/lib/refund";
import { findSent, rememberSent, type SentRefund } from "@/lib/refund-link";
import type { AddressCheck } from "../swap/use-swap-draft";
import { useWallet } from "../wallet/wallet-store";

/**
 * loading · wallet (the refund went to a wallet connected here) · no-key (to an address this browser has no key for) ·
 * error (the balance couldn't be read) · empty (nothing there yet, read again on a timer) · form · sent.
 */
export type OriginRefundPhase = "loading" | "wallet" | "no-key" | "error" | "empty" | "form" | "sent";

/** A send this recent is still settling: the balance read may not show it yet. */
const SETTLING_MS = 2 * 60_000;

export function originRefundPhase(
  key: string | null | undefined,
  ownWallet: boolean,
  balance: { failed: boolean; amount: bigint | null },
  sent: SentRefund | null,
  now = Date.now(),
): OriginRefundPhase {
  if (key === undefined) return "loading";
  if (key === null) return ownWallet ? "wallet" : "no-key";
  // After a send only the unused fee is left behind; half of what was sent or more means money came back or arrived anew.
  if (sent && (now - sent.at < SETTLING_MS || balance.amount === null || balance.amount * 2n < BigInt(sent.amount))) return "sent";
  if (balance.amount === null) return balance.failed ? "error" : "loading";
  return balance.amount === 0n ? "empty" : "form";
}

/** Why the browser won't sign, in words. */
export function refusalText(refusal: RefundRefusal, chain: string): string {
  switch (refusal) {
    case "address":
      return `Enter a valid ${chain} address.`;
    case "fee":
      return "The network fee would take more than a tenth of this right now. Try again later.";
    case "empty":
      return "There's too little here to cover the network fee.";
    default:
      return "The numbers we got back didn't look right, so nothing was signed. Try again.";
  }
}

/**
 * A refund Relay sent back to this order's refund key (an address on the chain sent from), sent on from the browser:
 * where to (a typed address, or a connected wallet there), what arrives after the network fee, then the transfer,
 * built and signed here and relayed by our API. `keys`: the secrets this browser has for the order (null while read).
 */
export function useOriginRefund(status: OrderStatus, keys: readonly string[] | null) {
  const { order } = status;
  const token = order.send.token;
  const chain = token.chain.id;
  const address = order.refundTo;
  const qc = useQueryClient();
  const solana = useWallet((s) => s.account?.address ?? null);
  const evm = useWallet((s) => s.evm?.address ?? null);
  const own = walletOn(chain, { solana, evm });

  const [key, setKey] = useState<string | null>();
  const candidates = keys?.join(" ");
  useEffect(() => {
    if (candidates === undefined) return;
    let live = true;
    void keyFor(chain, address, candidates ? candidates.split(" ") : []).then((found) => {
      if (live) setKey(found);
    });
    return () => {
      live = false;
    };
  }, [chain, address, candidates]);

  const balance = useQuery(queries.refundBalance(key ? chain : null, address));
  const held = balance.data?.balance ?? null;
  const [sent, setSent] = useState(() => findSent(order.id));
  const ownWallet = !!own && (chain === "sol" ? own === address : own.toLowerCase() === address.toLowerCase());
  const phase = originRefundPhase(key, ownWallet, { failed: balance.isError, amount: held ? BigInt(held.amount) : null }, sent);

  const [typed, setTyped] = useState("");
  const fromWallet = !typed && !ownWallet ? own : null;
  const recipient = typed || fromWallet || "";
  const recipientCheck: AddressCheck = !recipient ? "empty" : isAddress(chain, recipient) ? "valid" : "invalid";
  const valid = recipientCheck === "valid" ? recipient : null;

  const preview = useQuery(queries.refundPrepare(phase === "form" && valid ? { chain, from: address, to: valid } : null));
  const previewed = preview.data && valid ? refundAmounts(chain, preview.data, address, valid) : null;

  const send = useMutation({
    mutationFn: async (to: string): Promise<SentRefund> => {
      if (!key) throw new ApiError(0, "internal", "Open this swap's original link to send your refund.");
      const prepared = await api.refundPrepare({ chain, from: address, to });
      // Nothing is signed unless the numbers make sense: this chain, this address, a fee of at most a tenth.
      const amounts = refundAmounts(chain, prepared, address, to);
      if (typeof amounts === "string") throw new ApiError(0, "internal", refusalText(amounts, token.chain.name));
      const signed = await signRefund(chain, key, prepared, to);
      const { hash, url } = await api.refundSend({ chain, from: address, to, signed });
      const record = { hash, url, amount: amounts.send.toString(), to, at: Date.now() };
      rememberSent(order.id, record);
      return record;
    },
    onSuccess: setSent,
    onSettled: () => void qc.invalidateQueries({ queryKey: queryKeys.refundBalance(chain, address) }),
  });

  const error = send.error ? (isApiError(send.error) ? send.error : new ApiError(0, "internal", "Something went wrong. Try again in a moment.")) : null;
  const ready = !!valid && typeof previewed === "object" && previewed !== null && !send.isPending;

  return {
    phase,
    token,
    balance: held,
    sent,
    recipient,
    recipientCheck,
    fromWallet: !!fromWallet,
    setRecipient: (text: string) => {
      send.reset();
      setTyped(text.trim());
    },
    preview,
    /** What arrives and the most the fee can be, or why it can't be sent, for the address entered. */
    previewed,
    ready,
    start: () => {
      if (ready && valid) send.mutate(valid);
    },
    pending: send.isPending,
    error,
    reload: () => void balance.refetch(),
  };
}

export type OriginRefundState = ReturnType<typeof useOriginRefund>;
