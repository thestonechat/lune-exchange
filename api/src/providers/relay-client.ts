/**
 * Relay's API (https://docs.relay.link). Quotes: POST /quote/v3 with RELAY_API_KEY, else the keyless /quote/v2
 * (deprecated: throttled from Jan 9 2027, retired Feb 23 2027). Both take the same request and answer the same quote
 * in two shapes (v2 nests each transaction in `steps[].items[]`, v3 flattens them), read here into one. Prices while
 * browsing: POST /price, the quote's numbers without transactions (also deprecated on the same dates, for /quote/v3
 * with `indicativeQuote`). Status: ./relay-status.ts.
 */
import { z } from "zod";
import { env } from "../env";
import { ApiFailure } from "../http";
import { budget } from "./budget";
import { orderDataSchema } from "./relay-protocol";
import { saidIn, upstream } from "./upstream";

export const BASE_URL = "https://api.relay.link";
export const units = z.string().regex(/^\d+$/);

/**
 * Our key's limits a minute, kept a little under: /quote/* 50, /price 100, /requests/v3 200, the rest 200. Other
 * /requests/* paths allow 1 a minute: never called.
 */
export const RELAY_BUDGETS = {
  quote: budget("Relay /quote", 45),
  price: budget("Relay /price", 90),
  requests: budget("Relay /requests/v3", 180),
  other: budget("Relay status", 180),
};

export type QuoteBody = {
  user: string;
  recipient: string;
  originChainId: number;
  destinationChainId: number;
  originCurrency: string;
  destinationCurrency: string;
  amount: string;
  tradeType: "EXACT_INPUT";
  slippageTolerance: string;
  appFees?: { recipient: string; fee: string }[];
  useDepositAddress?: true;
  strict?: true;
  refundTo?: string;
};

const currencyAmount = z.object({ currency: z.object({ chainId: z.number(), address: z.string() }), amount: units, minimumAmount: units.optional() });
export const routeLeg = z.object({ inputCurrency: currencyAmount, outputCurrency: currencyAmount });
const detailsSchema = z.object({
  sender: z.string(),
  recipient: z.string(),
  currencyIn: currencyAmount,
  currencyOut: currencyAmount.extend({ minimumAmount: units }),
  timeEstimate: z.number().nonnegative(),
  route: z.object({ origin: routeLeg.optional() }).nullish(),
});
const protocolSchema = z.object({ v2: z.object({ orderId: z.string(), orderData: orderDataSchema }).optional() }).nullish();
const stepBase = { id: z.string(), kind: z.string() };
const quoteBase = { requestId: z.string(), details: detailsSchema, protocol: protocolSchema };

const v2Schema = z.object({
  ...quoteBase,
  steps: z.array(z.object({ ...stepBase, depositAddress: z.string().nullish(), items: z.array(z.object({ data: z.unknown() })) })),
});
const v3Schema = z.object({
  ...quoteBase,
  steps: z.array(z.object({ ...stepBase, data: z.unknown(), depositAddress: z.object({ address: z.string(), type: z.enum(["strict", "open"]) }).nullish() })),
});

export type RelayStep = { id: string; kind: string; data: unknown; depositAddress: string | null };
export type RelayQuote = {
  requestId: string;
  steps: RelayStep[];
  details: z.infer<typeof detailsSchema>;
  /** The protocol order a deposit commits to (cross-chain routes); null for a same-chain swap. */
  order: { id: string; data: z.infer<typeof orderDataSchema> } | null;
};

const orderOf = (protocol: z.infer<typeof protocolSchema>) => (protocol?.v2 ? { id: protocol.v2.orderId, data: protocol.v2.orderData } : null);

/** A v2 quote: each item is a step of its own, as v3 has them. */
export const fromV2 = (raw: z.infer<typeof v2Schema>): RelayQuote => ({
  requestId: raw.requestId,
  details: raw.details,
  order: orderOf(raw.protocol),
  steps: raw.steps.flatMap((step) =>
    step.items.map((item) => ({ id: step.id, kind: step.kind, data: item.data, depositAddress: step.depositAddress || null })),
  ),
});

/** A v3 quote. Only a strict (one-time) deposit address is taken: an open one would fill a second deposit too. */
export const fromV3 = (raw: z.infer<typeof v3Schema>): RelayQuote => ({
  requestId: raw.requestId,
  details: raw.details,
  order: orderOf(raw.protocol),
  steps: raw.steps.map((step) => ({
    id: step.id,
    kind: step.kind,
    data: step.data,
    depositAddress: step.depositAddress?.type === "strict" ? step.depositAddress.address : null,
  })),
});

export const parseV2 = (json: unknown) => fromV2(v2Schema.parse(json));
export const parseV3 = (json: unknown) => fromV3(v3Schema.parse(json));

/** Codes that mean no route for these terms; UNAUTHORIZED is a Solana deposit address asked for without an API key. */
const NO_ROUTE = new Set(
  `NO_SWAP_ROUTES_FOUND NO_INTERNAL_SWAP_ROUTES_FOUND NO_QUOTES UNSUPPORTED_CHAIN UNSUPPORTED_CURRENCY UNSUPPORTED_ROUTE
  UNSUPPORTED_EXECUTION_TYPE INVALID_INPUT_CURRENCY INVALID_OUTPUT_CURRENCY CHAIN_DISABLED ROUTE_TEMPORARILY_RESTRICTED
  SWAP_IMPACT_TOO_HIGH SOLANA_TX_TOO_LARGE SANCTIONED_CURRENCY UNAUTHORIZED`.split(/\s+/),
);

/** What a refused quote means for the user, by Relay's `errorCode`. */
export function refusal(status: number, body: unknown, destination: string): ApiFailure {
  const code = typeof body === "object" && body !== null ? (body as { errorCode?: unknown }).errorCode : undefined;
  if (code === "AMOUNT_TOO_LOW") return new ApiFailure("invalid_request", "This amount is too small to swap. Try a bigger amount.", "amount");
  if (code === "AMOUNT_TOO_HIGH" || code === "INSUFFICIENT_LIQUIDITY")
    return new ApiFailure("invalid_request", "This amount is too large to swap. Try a smaller amount.", "amount");
  if (code === "INVALID_ADDRESS" || code === "INVALID_RECIPIENT")
    return new ApiFailure("invalid_request", `Enter a valid ${destination} address.`, "recipient");
  if (code === "BLOCKED_WALLET_ADDRESS" || code === "SANCTIONED_WALLET_ADDRESS") return new ApiFailure("restricted", "We can't swap with this address.");
  // /price leaves out `errorCode` ("Invalid input currency"): its words say the same.
  const noRoute = typeof code === "string" ? NO_ROUTE.has(code) : /invalid (input|output|input or output) currency|no routes? found/i.test(saidIn(body));
  if (noRoute) return new ApiFailure("not_found", "No swap for this pair right now. Try another amount or token.");
  console.error(`Relay answered ${status}: ${saidIn(body)}`);
  return new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");
}

/** A quote for `body`, in one shape whichever endpoint answered. `destination` names the chain in a refusal. */
export async function requestQuote(body: QuoteBody, destination: string): Promise<RelayQuote> {
  const key = env().RELAY_API_KEY;
  const refuse = (status: number, json: unknown) => refusal(status, json, destination);
  const budget = RELAY_BUDGETS.quote;
  if (key) return fromV3(await upstream("Relay", `${BASE_URL}/quote/v3`, v3Schema, { body, headers: { "x-api-key": key }, refuse, budget }));
  return fromV2(await upstream("Relay", `${BASE_URL}/quote/v2`, v2Schema, { body, refuse, budget }));
}

const priceSchema = z.object({ details: detailsSchema });
export type RelayPrice = z.infer<typeof priceSchema>["details"];

/**
 * The quote's numbers for `body`, without transactions or a deposit address: what browsing needs. Net of every fee,
 * our app fee included, like the quote. Measured live (Nov 2026) against /quote/v3 for the same request: the same to
 * the unit for wallet routes across chains, 1-2 bps lower for a same-chain swap and 2-5 bps lower for a deposit.
 */
export async function requestPrice(body: QuoteBody, destination: string): Promise<RelayPrice> {
  const refuse = (status: number, json: unknown) => refusal(status, json, destination);
  const headers = { "x-api-key": env().RELAY_API_KEY };
  return (await upstream("Relay", `${BASE_URL}/price`, priceSchema, { body, headers, refuse, budget: RELAY_BUDGETS.price })).details;
}
