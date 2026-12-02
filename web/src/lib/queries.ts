/** React Query keys and options in one place (the query-key factory). */

import type { ClaimQuoteRequest } from "@lune-exchange/shared/contracts/claim";
import type { OrderState, QuoteRequest } from "@lune-exchange/shared/contracts/quote";
import type { RefundPrepareRequest } from "@lune-exchange/shared/contracts/refund";
import { queryOptions, skipToken } from "@tanstack/react-query";
import { api, isRetryable } from "./api";
import { parseOrderId, parseWalletSwapId } from "./route";

const SECOND = 1000;

/** A refusal (restricted, not found…) is final: asking again would only repeat it. */
const refused = (state: { status: string; error: unknown }) => state.status === "error" && !isRetryable(state.error);

export const queryKeys = {
  tokens: () => ["tokens"] as const,
  quote: (request: QuoteRequest | null) => ["quote", request] as const,
  order: (id: string) => ["order", id] as const,
  walletSwap: (id: string) => ["wallet-swap", id] as const,
  claimBalance: (account: string | null, asset: string) => ["claim-balance", account, asset] as const,
  claimQuote: (request: ClaimQuoteRequest | null) => ["claim-quote", request] as const,
  refundBalance: (chain: string | null, address: string) => ["refund-balance", chain, address] as const,
  refundPrepare: (request: RefundPrepareRequest | null) => ["refund-prepare", request] as const,
};

/** Relay's status API allows few requests: its orders and swaps are asked at most this often. */
export const RELAY_POLL_MS = 10 * SECOND;

/** States that won't change again: polling stops. */
export const FINAL: readonly OrderState[] = ["success", "refunded", "failed"];

/** While browsing, a dry quote is re-priced this often (it never "expires": it's just refreshed). */
export const QUOTE_REFRESH_MS = 20 * SECOND;

/** A live price: refreshed on a timer, a refusal asked again only when it might change. */
const repriced = {
  staleTime: QUOTE_REFRESH_MS - 2 * SECOND,
  refetchInterval: (q: { state: { status: string; error: unknown } }) =>
    q.state.status === "error" ? (isRetryable(q.state.error) ? 10 * SECOND : false) : QUOTE_REFRESH_MS,
  retry: (failures: number, error: unknown) => failures < 2 && isRetryable(error),
  refetchOnWindowFocus: true,
};

export const queries = {
  tokens: () =>
    queryOptions({
      queryKey: queryKeys.tokens(),
      queryFn: api.tokens,
      staleTime: 60 * SECOND,
      // Unreachable at first: ask again soon, quietly.
      refetchInterval: (q) => (q.state.status === "error" && !q.state.data ? 10 * SECOND : 60 * SECOND),
    }),
  quote: (request: QuoteRequest | null) =>
    queryOptions({
      queryKey: queryKeys.quote(request),
      queryFn: request ? () => api.quote(request) : skipToken,
      ...repriced,
    }),
  order: (id: string, memo?: string | null) => {
    const relay = parseOrderId(id).provider === "relay";
    return queryOptions({
      queryKey: queryKeys.order(id),
      queryFn: () => api.order(id, memo),
      retry: (failures, error) => failures < 3 && isRetryable(error),
      refetchInterval: (q) => {
        if (refused(q.state)) return false;
        const state = q.state.data?.state;
        if (state && FINAL.includes(state)) return false;
        return relay ? RELAY_POLL_MS : state === "awaiting_deposit" ? 6 * SECOND : 3 * SECOND;
      },
      refetchOnWindowFocus: true,
    });
  },
  /**
   * What a refund key's account holds of the refunded token (null account: no key yet). While it's empty (a refund still
   * arriving, a claim under way or coming back) it is read again every few seconds.
   */
  claimBalance: (account: string | null, asset: string) =>
    queryOptions({
      queryKey: queryKeys.claimBalance(account, asset),
      queryFn: account ? () => api.claimBalance(account, asset) : skipToken,
      retry: (failures, error) => failures < 3 && isRetryable(error),
      refetchInterval: (q) => (q.state.data?.balance.amount === "0" ? 8 * SECOND : false),
      refetchOnWindowFocus: true,
    }),
  /**
   * What an origin-chain refund key's address holds (null chain: no key yet): read every few seconds while it's empty (the
   * refund still arriving), calmer once it's there.
   */
  refundBalance: (chain: string | null, address: string) =>
    queryOptions({
      queryKey: queryKeys.refundBalance(chain, address),
      queryFn: chain ? () => api.refundBalance(chain, address) : skipToken,
      retry: (failures, error) => failures < 3 && isRetryable(error),
      refetchInterval: (q) => (q.state.data?.balance.amount === "0" ? 8 * SECOND : 30 * SECOND),
      refetchOnWindowFocus: true,
    }),
  /** The numbers a refund's transfer needs (its fee, for the preview), refreshed like a price. */
  refundPrepare: (request: RefundPrepareRequest | null) =>
    queryOptions({
      queryKey: queryKeys.refundPrepare(request),
      queryFn: request ? () => api.refundPrepare(request) : skipToken,
      ...repriced,
    }),
  /** What a refund claim would deliver, re-priced like a swap's. */
  claimQuote: (request: ClaimQuoteRequest | null) =>
    queryOptions({
      queryKey: queryKeys.claimQuote(request),
      queryFn: request ? () => api.claimQuote(request) : skipToken,
      ...repriced,
    }),
  /**
   * A wallet-signed swap, by its wallet swap id (or a Jupiter signature and its last block, from an older link), polled
   * until it settles: briskly on Jupiter (a second or two), calmer on the routes that can take minutes, and Relay's
   * at its own pace.
   */
  walletSwap: (id: string, until: number) => {
    const walletId = parseWalletSwapId(id);
    return queryOptions({
      queryKey: queryKeys.walletSwap(id),
      queryFn: () => (walletId ? api.walletStatus(id) : api.jupiterStatus(id, until)),
      retry: (failures, error) => failures < 3 && isRetryable(error),
      refetchInterval: (q) => {
        if (refused(q.state) || (q.state.data && q.state.data.state !== "processing")) return false;
        if (!walletId || walletId.provider === "jupiter") return 1500;
        return walletId.provider === "relay" ? RELAY_POLL_MS : 3 * SECOND;
      },
    });
  },
};
