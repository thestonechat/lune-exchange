import { isAddress } from "@lune-exchange/shared/chains";
import type { QuoteRequest } from "@lune-exchange/shared/contracts/quote";
import type { Money, Token } from "@lune-exchange/shared/contracts/tokens";
import { useCallback, useMemo } from "react";
import { type AmountUnit, baseUnitsToEntry, cleanAmount, convertEntry, entryToBaseUnits, unitDecimals } from "@/lib/amount";
import { type ConnectedWallets, type RefundPlan, refundPlan, walletOn } from "@/lib/refund";
import { useWallet } from "../wallet/wallet-store";
import { type Side, useDraftStore } from "./draft-store";
import { usePagePair } from "./page-pair";

/** Send SOL, receive USDC on Base: a cross-chain swap a Solana wallet can pay for in one tap. */
const DEFAULT_FROM = "nep141:sol.omft.near";
const DEFAULT_TO = "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near";

export type AddressCheck = "empty" | "valid" | "invalid";
/** Where an address came from: typed, or the connected wallet. */
export type AddressSource = "typed" | "wallet" | null;
const check = (token: Token | null, text: string): AddressCheck => (!text ? "empty" : token && isAddress(token.chain.id, text) ? "valid" : "invalid");

/**
 * The form's meaning: the tokens on each side (from the live list; until the user picks, a swap page's pair, else the
 * default), the amount in base units, the receive address and
 * whether it looks right, where a refund would go (`refundPlan`: never typed), and the quote request they make. A
 * connected wallet fills a receive address the user left empty on its chain (Solana, or any EVM chain).
 */
export function useSwapDraft(tokens: Token[] | undefined) {
  const draft = useDraftStore();
  const solanaWallet = useWallet((s) => s.account?.address ?? null);
  const evmWallet = useWallet((s) => s.evm?.address ?? null);
  const wallets: ConnectedWallets = { solana: solanaWallet, evm: evmWallet };
  const page = usePagePair(tokens);
  const list = tokens ?? [];
  const find = (id: string | null) => (id ? list.find((t) => t.assetId === id) : undefined);
  const from = find(draft.from) ?? page?.from ?? find(DEFAULT_FROM) ?? list[0] ?? null;
  const to = find(draft.to) ?? page?.to ?? find(DEFAULT_TO) ?? list.find((t) => t !== from) ?? null;

  const amount = from ? entryToBaseUnits(draft.entry, draft.unit, from.decimals, from.priceUsd) : null;
  const sendAmount = amount && amount > 0n ? amount : null;

  const recipient = draft.recipient || (to && walletOn(to.chain.id, wallets)) || "";
  const recipientSource: AddressSource = draft.recipient ? "typed" : recipient ? "wallet" : null;
  const refund: RefundPlan = from && to ? refundPlan({ from: from.chain.id, to: to.chain.id, wallets, recipient }) : null;
  // The connected wallet that holds what is sent: the routes it signs are priced (and taken) only with it.
  const owner = from ? walletOn(from.chain.id, wallets) : null;

  const fromId = from?.assetId;
  const toId = to?.assetId;
  const amountText = sendAmount?.toString();
  const usable = (token: Token | null, address: string) => (check(token, address) === "valid" ? address : undefined);
  const recipientUsable = usable(to, recipient);
  // Keyed by value: a refetched token list must not look like a new request. The connected wallets go along to be
  // screened like every address.
  const request = useMemo<QuoteRequest | null>(() => {
    if (!fromId || !toId || !amountText) return null;
    const connected = [solanaWallet, evmWallet].filter((a): a is string => !!a);
    return {
      from: fromId,
      to: toId,
      amount: amountText,
      recipient: recipientUsable,
      wallets: connected.length ? connected : undefined,
      owner: owner ?? undefined,
    };
  }, [fromId, toId, amountText, recipientUsable, solanaWallet, evmWallet, owner]);

  const { setEntry: storeEntry, setUnit, setPair, flip: storeFlip } = draft;
  const setEntry = useCallback(
    (text: string) => storeEntry(cleanAmount(text, unitDecimals(draft.unit, from?.decimals ?? 18))),
    [storeEntry, draft.unit, from?.decimals],
  );

  const toggleUnit = useCallback(() => {
    if (!from?.priceUsd) return;
    const next: AmountUnit = draft.unit === "usd" ? "token" : "usd";
    setUnit(next, convertEntry(draft.entry, draft.unit, from.decimals, from.priceUsd));
  }, [from, draft.unit, draft.entry, setUnit]);

  /** Trade places; the quoted amount becomes what is sent, so the numbers stay about the same size. */
  const flip = useCallback(
    (quoted?: Money | null) => {
      if (!from || !to) return;
      const entry = quoted && quoted.token.assetId === to.assetId ? baseUnitsToEntry(BigInt(quoted.amount), to.decimals, Math.min(to.decimals, 6)) : "";
      storeFlip(from.assetId, to.assetId, entry);
    },
    [from, to, storeFlip],
  );

  /** Choose a token for one side. Picking the other side's token flips the pair instead. */
  const pick = useCallback(
    (side: Side, assetId: string, quoted?: Money | null) => {
      if (!from || !to) return;
      const other = side === "from" ? to : from;
      if (assetId === other.assetId) return flip(quoted);
      setPair(side === "from" ? assetId : from.assetId, side === "to" ? assetId : to.assetId);
      if (side === "from" && draft.unit === "token") storeEntry("");
    },
    [from, to, flip, setPair, storeEntry, draft.unit],
  );

  return {
    from,
    to,
    entry: draft.entry,
    unit: draft.unit,
    flips: draft.flips,
    sendAmount,
    /** The connected wallet that holds what is sent (on its chain), if any: it signs the wallet routes. */
    owner,
    recipient,
    recipientCheck: check(to, recipient),
    recipientSource,
    /** Where a refund would go; null when nowhere is safe (see `refundPlan`). */
    refund,
    request,
    setEntry,
    toggleUnit,
    setRecipient: draft.setRecipient,
    flip,
    pick,
    clearAmount: draft.clearAmount,
  };
}

export type SwapDraft = ReturnType<typeof useSwapDraft>;
