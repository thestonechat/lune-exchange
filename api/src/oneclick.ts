/**
 * NEAR Intents' 1Click API (https://docs.near-intents.org/integration/distribution-channels/1click-api/about-1click-api):
 * the HTTP client and the shapes we rely on. Only the fields we use are checked; anything else 1Click adds passes.
 * The API key (ONECLICK_API_KEY) goes out as `X-API-Key` and nowhere else.
 */
import type { SignedIntent } from "@lune-exchange/shared/contracts/claim";
import { z } from "zod";
import { env } from "./env";
import { ApiFailure } from "./http";

const TIMEOUT_MS = 12_000;

const tokenSchema = z.object({
  assetId: z.string(),
  decimals: z.number().int(),
  blockchain: z.string(),
  symbol: z.string(),
  price: z.number().nullish(),
  contractAddress: z.string().nullish(),
  coingeckoId: z.string().nullish(),
});
export type OneClickToken = z.infer<typeof tokenSchema>;

const units = z.string().regex(/^\d+$/);
const usd = z.coerce.number().nullish();

export const quoteRequestSchema = z.object({
  dry: z.boolean(),
  /** "MEMO" where the origin chain matches deposits by memo (Stellar). */
  depositMode: z.enum(["SIMPLE", "MEMO"]).optional(),
  swapType: z.literal("EXACT_INPUT"),
  slippageTolerance: z.number().int(),
  originAsset: z.string(),
  /** ORIGIN_CHAIN: a deposit sent on the origin chain. INTENTS: paid from a NEAR Intents account (a refund claim). */
  depositType: z.enum(["ORIGIN_CHAIN", "INTENTS"]),
  destinationAsset: z.string(),
  amount: units,
  refundTo: z.string(),
  /** ORIGIN_CHAIN: back to an address on the origin chain. INTENTS: into a NEAR Intents account (`refundTo`). */
  refundType: z.enum(["ORIGIN_CHAIN", "INTENTS"]),
  recipient: z.string(),
  recipientType: z.literal("DESTINATION_CHAIN"),
  deadline: z.string(),
  appFees: z.array(z.object({ recipient: z.string(), fee: z.number().int() })).optional(),
  quoteWaitingTimeMs: z.number().int().optional(),
});
export type OneClickQuoteRequest = z.infer<typeof quoteRequestSchema>;

const quoteSchema = z.object({
  depositAddress: z.string().nullish(),
  depositMemo: z.string().nullish(),
  amountIn: units,
  amountInUsd: usd,
  minAmountIn: units.nullish(),
  amountOut: units,
  amountOutUsd: usd,
  minAmountOut: units,
  deadline: z.string().nullish(),
  timeWhenInactive: z.string().nullish(),
  timeEstimate: z.number().nonnegative().default(0),
  withdrawFee: units.nullish(),
  refundFee: units.nullish(),
});

export const quoteResponseSchema = z.object({
  timestamp: z.string(),
  signature: z.string(),
  quoteRequest: z.object({
    originAsset: z.string(),
    destinationAsset: z.string(),
    recipient: z.string(),
    refundTo: z.string(),
    depositType: z.string().nullish(),
    refundType: z.string().nullish(),
    deadline: z.string(),
    appFees: z.array(z.object({ recipient: z.string(), fee: z.number() })).nullish(),
  }),
  quote: quoteSchema,
});
export type OneClickQuote = z.infer<typeof quoteResponseSchema>;

export const statusValues = ["PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "INCOMPLETE_DEPOSIT", "PROCESSING", "SUCCESS", "REFUNDED", "FAILED"] as const;

const txSchema = z.object({ hash: z.string(), explorerUrl: z.string().nullish() });

export const statusResponseSchema = z.object({
  status: z.enum(statusValues),
  updatedAt: z.string(),
  quoteResponse: quoteResponseSchema,
  swapDetails: z
    .object({
      amountOut: units.nullish(),
      refundedAmount: units.nullish(),
      refundReason: z.string().nullish(),
      depositedAmount: units.nullish(),
      originChainTxHashes: z.array(txSchema).default([]),
      destinationChainTxHashes: z.array(txSchema).default([]),
    })
    .partial()
    .default({}),
});
export type OneClickStatus = z.infer<typeof statusResponseSchema>;

/** A transfer from a NEAR Intents account into a claim's deposit address, to be signed by that account's key. */
export const generatedIntentSchema = z.object({ intent: z.object({ standard: z.literal("raw_ed25519"), payload: z.string() }) });

const submittedSchema = z.object({ intentHash: z.string().nullish() });

const errorSchema = z.object({ message: z.union([z.string(), z.array(z.string())]) });

/** A 4xx from 1Click: what it said, for the user to fix (an amount too small, an address it won't take). */
export class OneClickRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<S extends z.ZodType>(
  path: string,
  schema: S,
  init: { method?: "GET" | "POST"; body?: unknown; authed?: boolean } = {},
): Promise<z.output<S>> {
  const { ONECLICK_URL, ONECLICK_API_KEY } = env();
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (ONECLICK_API_KEY && init.authed !== false) headers["x-api-key"] = ONECLICK_API_KEY;
  let response: Response;
  try {
    response = await fetch(`${ONECLICK_URL}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    throw new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const said = errorSchema.safeParse(body);
    const message = said.success ? [said.data.message].flat().join(", ") : `1Click answered ${response.status}`;
    if (response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 429)
      throw new OneClickRefusal(response.status, message);
    console.error(`1Click ${path.split("?")[0]} answered ${response.status}: ${message}`);
    throw new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    console.error(`1Click ${path.split("?")[0]} sent an unexpected shape`, parsed.error.issues.slice(0, 3));
    throw new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");
  }
  return parsed.data;
}

export const oneClick = {
  tokens: () => call("/v0/tokens", z.array(tokenSchema), { authed: false }),
  quote: (request: OneClickQuoteRequest) => call("/v0/quote", quoteResponseSchema, { method: "POST", body: request }),
  status: (depositAddress: string, memo?: string) =>
    call(`/v0/status?${new URLSearchParams({ depositAddress, ...(memo ? { depositMemo: memo } : {}) })}`, statusResponseSchema),
  submitDeposit: (depositAddress: string, txHash: string, memo?: string) =>
    call("/v0/deposit/submit", statusResponseSchema, { method: "POST", body: { depositAddress, txHash, ...(memo ? { memo } : {}) } }),
  /** The transfer that pays an INTENTS-funded order (a claim), for `signerId` to sign. */
  generateIntent: (signerId: string, depositAddress: string) =>
    call("/v0/generate-intent", generatedIntentSchema, {
      method: "POST",
      body: { type: "swap_transfer", standard: "raw_ed25519", signerId, depositAddress },
    }),
  submitIntent: (signedData: SignedIntent) => call("/v0/submit-intent", submittedSchema, { method: "POST", body: { type: "swap_transfer", signedData } }),
};
