import type { Quote, QuoteRequest } from "@lune-exchange/shared/contracts/quote";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";
import { useDebounced, useNow } from "@/lib/hooks";
import { QUOTE_REFRESH_MS, queries } from "@/lib/queries";

/** A route the user's own wallet signs (no deposit address): it needs a connected wallet on the chain sent from. */
export const needsWallet = (quote: Quote) => quote.flow === "wallet";

/**
 * The live price as the form sees it. It never "expires": it is re-priced quietly, the old numbers stay until the new
 * land. The API ranks every route the user can take now; Swap takes the first.
 */
export interface QuoteView {
  /** The quote Swap takes: the best the user can take now (possibly for the previous amount while the next loads: `stale`). */
  data: Quote | undefined;
  /** A route that beats the pick but needs a connected wallet on the chain sent from. */
  better: Quote | null;
  /** Asking for this amount's first price. */
  loading: boolean;
  /** Re-pricing in the background. */
  refreshing: boolean;
  stale: boolean;
  /** Why there is no price, in one sentence, and which input it's about. `final`: a refusal (restricted), not retried. */
  error: { message: string; field: ApiError["field"]; final: boolean } | null;
  /** Seconds until the next re-price, for the ring. */
  secondsLeft: number;
  totalSeconds: number;
  refresh: () => void;
}

export function useQuote(request: QuoteRequest | null): QuoteView {
  const debounced = useDebounced(request, 400);
  const settled = request ? debounced : null;
  const query = useQuery({ ...queries.quote(settled), placeholderData: keepPreviousData });
  const now = useNow(1000);
  const set = request ? query.data : undefined;
  const typing = request !== settled;
  const first = query.isFetching && (query.isPlaceholderData || !query.data);
  const failed = settled && query.isError && !query.isFetching;
  const error = failed
    ? query.error instanceof ApiError
      ? { message: query.error.message, field: query.error.field, final: query.error.code === "restricted" }
      : { message: "No price right now. Trying again…", field: undefined, final: false }
    : null;
  const next = query.dataUpdatedAt + QUOTE_REFRESH_MS;
  return {
    data: error ? undefined : set?.quotes[0],
    better: error ? null : (set?.better ?? null),
    loading: !!request && (typing || first),
    refreshing: !!request && query.isFetching && !first,
    stale: typing || query.isPlaceholderData,
    error,
    secondsLeft: set ? Math.max(0, Math.ceil((next - now) / 1000)) : 0,
    totalSeconds: QUOTE_REFRESH_MS / 1000,
    refresh: () => void query.refetch(),
  };
}
