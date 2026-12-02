/**
 * The browser's API client. Typed fetch, no runtime schemas: our own API validates everything it sends, so zod stays
 * on the server. Every failure is an `ApiError`.
 */
import type { Claim, ClaimBalance, ClaimQuoteRequest, ClaimRequest, ClaimSubmit, ClaimSubmitted } from "@lune-exchange/shared/contracts/claim";
import type { ApiErrorBody, DepositNotice, Order, OrderRequest, OrderStatus, Quote, QuoteRequest, QuoteSet } from "@lune-exchange/shared/contracts/quote";
import type { RefundBalance, RefundPrepared, RefundPrepareRequest, RefundSend, RefundSent } from "@lune-exchange/shared/contracts/refund";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import type {
  EvmDeposit,
  EvmDepositRequest,
  SolanaDeposit,
  SolanaDepositRequest,
  WalletSwap,
  WalletSwapRequest,
  WalletSwapStatus,
} from "@lune-exchange/shared/contracts/wallet";

/** Empty or unset: same-origin `/api` (a proxy or rewrite strips the prefix). */
const API = (import.meta.env.PUBLIC_API_URL || "/api").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorBody["code"] | "network",
    message: string,
    readonly field?: ApiErrorBody["field"],
  ) {
    super(message);
  }
}

export const isApiError = (error: unknown, code?: ApiError["code"]): error is ApiError => error instanceof ApiError && (!code || error.code === code);
/** Worth asking again: our side or the network hiccuped, not a refusal (`restricted`, `invalid_request`, `not_found`). */
export const isRetryable = (error: unknown) => !(error instanceof ApiError) || ["network", "unavailable", "internal", "rate_limited"].includes(error.code);

const SOMETHING_WRONG = "Something went wrong. Try again in a moment.";

/** The `{ error: { code, message, field? } }` body of a non-2xx answer, if that is what came back. */
function errorBody(json: unknown): ApiErrorBody | null {
  if (typeof json !== "object" || json === null || !("error" in json)) return null;
  const { error } = json;
  if (typeof error !== "object" || error === null || !("code" in error) || !("message" in error)) return null;
  if (typeof error.code !== "string" || typeof error.message !== "string") return null;
  return error as ApiErrorBody;
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network", "You seem to be offline. Check your connection.");
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = errorBody(json);
    throw failure ? new ApiError(response.status, failure.code, failure.message, failure.field) : new ApiError(response.status, "internal", SOMETHING_WRONG);
  }
  if (json === null) throw new ApiError(response.status, "internal", SOMETHING_WRONG);
  return json as T;
}

export const api = {
  tokens: () => request<Token[]>("/tokens"),
  quote: (body: QuoteRequest) => request<QuoteSet>("/quote", body),
  createOrder: (body: OrderRequest) => request<Order>("/order", body),
  order: (id: string, memo?: string | null) => request<OrderStatus>(`/order?${new URLSearchParams({ id, ...(memo ? { memo } : {}) })}`),
  noteDeposit: (body: DepositNotice) => request<OrderStatus>("/order/deposit", body),
  solanaDeposit: (body: SolanaDepositRequest) => request<SolanaDeposit>("/solana/deposit", body),
  evmDeposit: (body: EvmDepositRequest) => request<EvmDeposit>("/evm/deposit", body),
  walletSwap: (body: WalletSwapRequest) => request<WalletSwap>("/wallet/swap", body),
  /** A wallet swap by its id (`<provider>:<chain>:<ref>`). */
  walletStatus: (id: string) => request<WalletSwapStatus>(`/wallet/status?${new URLSearchParams({ id })}`),
  /** A Jupiter swap by its signature, as its links had it before wallet swap ids. */
  jupiterStatus: (sig: string, until: number) => request<WalletSwapStatus>(`/jupiter/status?${new URLSearchParams({ sig, until: String(until) })}`),
  claimBalance: (account: string, asset: string) => request<ClaimBalance>(`/claim/balance?${new URLSearchParams({ account, asset })}`),
  claimQuote: (body: ClaimQuoteRequest) => request<Quote>("/claim/quote", body),
  claim: (body: ClaimRequest) => request<Claim>("/claim", body),
  claimSubmit: (body: ClaimSubmit) => request<ClaimSubmitted>("/claim/submit", body),
  refundBalance: (chain: string, address: string) => request<RefundBalance>(`/refund/balance?${new URLSearchParams({ chain, address })}`),
  refundPrepare: (body: RefundPrepareRequest) => request<RefundPrepared>("/refund/prepare", body),
  refundSend: (body: RefundSend) => request<RefundSent>("/refund/send", body),
};
