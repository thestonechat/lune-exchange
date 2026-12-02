/**
 * Where a Relay request stands. With RELAY_API_KEY: GET /requests/v3 (amounts, transactions, recipient), by deposit
 * address for an order (as Relay advises: a deposit can move to a new request id) or by request id for a wallet swap.
 * Keyless: GET /intents/status/v3. Each answer is shared for STATUS_TTL_MS, and the calls are on Relay's budget.
 */
import { z } from "zod";
import { ApiFailure } from "../http";
import { BASE_URL, RELAY_BUDGETS, routeLeg, units } from "./relay-client";
import { sharedFor, upstream } from "./upstream";

/** Pollers of one order share an answer this long (each order is polled every 10 s at most, see web/src/lib/queries.ts). */
const STATUS_TTL_MS = 5_000;

export const statusValues = ["waiting", "depositing", "pending", "submitted", "success", "failure", "refund"] as const;
export type RelayStatus = (typeof statusValues)[number];
type Tx = { hash: string; chainId: number };

/** Where a request stands, from either status endpoint; amounts only with the API key. */
export type Live = {
  status: RelayStatus;
  updatedAt: number | null;
  inTxs: Tx[];
  outTxs: Tx[];
  deposited: string | null;
  delivered: string | null;
  refunded: string | null;
  /** Who it delivers to (only with the API key). */
  recipient: string | null;
  /**
   * A failure that stays one: Relay won't refund it by itself (`refundFailReason`), or it was a same-chain swap the
   * wallet sent itself (reverted: nothing left the wallet). Any other failure may still be retried or refunded.
   */
  stuck: boolean;
};

const stuckBy = (reason: string | null | undefined, origin: number | undefined, destination: number | undefined) =>
  (!!reason && reason !== "N/A") || (origin !== undefined && origin === destination);
const notFound = () => new ApiFailure("not_found", "We can't find this swap. Check the link.");

const intentStatusSchema = z.object({
  status: z.enum([...statusValues, "unknown"]),
  inTxHashes: z.array(z.string()).optional(),
  txHashes: z.array(z.string()).optional(),
  updatedAt: z.number().optional(),
  originChainId: z.number().optional(),
  destinationChainId: z.number().optional(),
  refundFailReason: z.string().nullish(),
});

const intents = sharedFor<z.infer<typeof intentStatusSchema>>(STATUS_TTL_MS);

/** The keyless status of one request: null for a request Relay doesn't know. */
export function fromIntentStatus(raw: z.infer<typeof intentStatusSchema>): Live | null {
  if (raw.status === "unknown") return null;
  const origin = raw.originChainId ?? 0;
  // A refund goes back on the origin chain; a fill arrives on the destination.
  const outChain = raw.status === "refund" ? origin : (raw.destinationChainId ?? 0);
  return {
    status: raw.status,
    updatedAt: raw.updatedAt ?? null,
    inTxs: (raw.inTxHashes ?? []).map((hash) => ({ hash, chainId: origin })),
    outTxs: (raw.txHashes ?? []).map((hash) => ({ hash, chainId: outChain })),
    deposited: null,
    delivered: null,
    refunded: null,
    recipient: null,
    stuck: raw.status === "failure" && stuckBy(raw.refundFailReason, raw.originChainId, raw.destinationChainId),
  };
}

export async function intentStatus(requestId: string): Promise<Live | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(requestId)) throw notFound();
  const path = `/intents/status/v3?requestId=${requestId}`;
  return fromIntentStatus(
    await intents(path, () => upstream("Relay", `${BASE_URL}${path}`, intentStatusSchema, { refuse: notFound, budget: RELAY_BUDGETS.other })),
  );
}

const txSchema = z.object({ txHash: z.string(), chainId: z.number() });
const requestSchema = z.object({
  id: z.string(),
  status: z.enum(statusValues),
  recipient: z.string().nullish(),
  updatedAt: z.string(),
  duplicateDeposits: z.object({ parentRequestId: z.string().nullish() }).nullish(),
  data: z.object({
    refundFailReason: z.string().nullish(),
    inTxs: z.array(txSchema).nullish(),
    outTxs: z.array(txSchema).nullish(),
    route: z.object({ actual: z.object({ origin: routeLeg.nullish(), destination: routeLeg.nullish() }).nullish() }).nullish(),
    refundCurrencyData: z.object({ amount: units }).nullish(),
  }),
});
const requestsSchema = z.object({ requests: z.array(requestSchema) });

type Request = z.infer<typeof requestSchema>;

/** One request from GET /requests/v3, with what it moved. */
export function fromRequest(request: Request): Live {
  const { data } = request;
  const tx = (t: z.infer<typeof txSchema>) => ({ hash: t.txHash, chainId: t.chainId });
  return {
    status: request.status,
    updatedAt: Date.parse(request.updatedAt) || null,
    inTxs: (data.inTxs ?? []).map(tx),
    outTxs: (data.outTxs ?? []).map(tx),
    deposited: data.route?.actual?.origin?.inputCurrency.amount ?? null,
    delivered: request.status === "success" ? (data.route?.actual?.destination?.outputCurrency.amount ?? null) : null,
    refunded: request.status === "refund" ? (data.refundCurrencyData?.amount ?? null) : null,
    recipient: request.recipient ?? null,
    stuck:
      request.status === "failure" &&
      stuckBy(
        data.refundFailReason,
        data.route?.actual?.origin?.inputCurrency.currency.chainId,
        data.route?.actual?.destination?.outputCurrency.currency.chainId,
      ),
  };
}

/**
 * A deposit address's order, as Relay docs advise tracking it (a deposit can move to a new request id). Refunds of
 * extra deposits to the address are left out; of the rest (newest first), the oldest that has moved past waiting.
 */
export function fromRequests(requests: Request[]): Live | null {
  const request = requests
    .filter((r) => !r.duplicateDeposits?.parentRequestId)
    .reverse()
    .find((r) => r.status !== "waiting");
  return request ? fromRequest(request) : null;
}

const requestsBy = sharedFor<Request[]>(STATUS_TTL_MS);
const requests = (query: string, key: string) =>
  requestsBy(query, async () => {
    const call = { headers: { "x-api-key": key }, budget: RELAY_BUDGETS.requests };
    return (await upstream("Relay", `${BASE_URL}/requests/v3?${query}`, requestsSchema, call)).requests;
  });

/** Needs RELAY_API_KEY. Null until a deposit arrives. */
export async function depositAddressStatus(address: string, key: string): Promise<Live | null> {
  return fromRequests(await requests(`depositAddress=${encodeURIComponent(address)}&sortBy=createdAt&sortDirection=desc&limit=20`, key));
}

/** Needs RELAY_API_KEY: one request by id, with its amounts and recipient; null for one Relay doesn't know. */
export async function requestStatus(requestId: string, key: string): Promise<Live | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(requestId)) throw notFound();
  const [request] = await requests(`id=${requestId}`, key);
  return request ? fromRequest(request) : null;
}
