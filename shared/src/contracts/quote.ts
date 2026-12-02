/**
 * Swaps, as the browser and our server speak about them. Every swap settles through a provider, in one of two flows:
 *   - `deposit`: the user sends `send` to a deposit address only the provider's settlement can spend, and `receive`
 *     arrives at their address on the destination chain. NEAR Intents (1Click, any chain to any chain) and Relay.
 *   - `wallet`: the user's own connected wallet signs the provider's transaction (see ./wallet.ts). Relay, Jupiter
 *     (Solana), KyberSwap (one EVM chain) and Mayan (EVM and Solana).
 * We never hold funds or keys.
 *
 *   GET  /tokens                    → Token[]
 *   POST /quote   QuoteRequest      → QuoteSet       every provider's live price, the pick first (nothing reserved)
 *   POST /order   OrderRequest      → Order          a real quote with its deposit address
 *   GET  /order?id=<order id>[&memo] → OrderStatus   resumable from the URL alone; nothing is stored by us
 *   POST /order/deposit  DepositNotice → OrderStatus  optional: tells the provider the deposit's tx hash
 *
 * An order id is `<provider>:<provider's id>` (see `orderIdOf`); an id with no prefix is a NEAR Intents deposit
 * address, so links made before the prefix still open.
 *
 * A refund goes to the connected wallet on the chain sent from, or else to a key the browser makes for the order and
 * keeps (see ./claim.ts): the user never types a refund address. Every address in a request (receive, refund, connected
 * wallets) is screened against OFAC's SDN list first.
 */
import { z } from "zod";
import { DEPOSIT_PROVIDERS, PROVIDERS, WALLET_PROVIDERS } from "../providers";
import { moneySchema, positiveBaseUnitsSchema } from "./tokens";

export const addressSchema = z.string().trim().min(1).max(128);
const timestampSchema = z.iso.datetime({ offset: true });

export const quoteRequestSchema = z.object({
  /** Asset ids from GET /api/tokens. */
  from: z.string().min(1),
  to: z.string().min(1),
  /** What the user sends, in `from`'s base units. Our fee comes out of it. */
  amount: positiveBaseUnitsSchema,
  /** Optional while browsing: a typed address gets checked early; without one the price is the same. */
  recipient: addressSchema.optional(),
  /** The connected wallets (a Solana one, an EVM one), if any: screened like every address. */
  wallets: z.array(addressSchema).max(2).optional(),
  /** The connected wallet that holds `from` (on its chain), if any. Routes the wallet signs are offered only with one. */
  owner: addressSchema.optional(),
});
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;

/**
 * Where a refund goes. `origin_chain`: `refundTo` is an address on the chain sent from (the connected wallet). `intents`:
 * `refundTo` is the NEAR Intents account of a key only the user's browser holds, made for this one order; a refund
 * waits there until the user claims it to an address they choose (./claim.ts).
 */
export const refundTypeSchema = z.enum(["origin_chain", "intents"]);
export type RefundType = z.infer<typeof refundTypeSchema>;

/**
 * Every provider, in the order of how easy a refund is with it: equal quotes go to the earlier one. NEAR Intents
 * refunds into an account the user claims from; Relay to the origin chain; the wallet routes back to the wallet.
 */
export const providerSchema = z.enum(PROVIDERS);
export type ProviderId = z.infer<typeof providerSchema>;
/** The providers that settle by deposit address (the order flow below). */
export const depositProviderSchema = z.enum(DEPOSIT_PROVIDERS);
export type DepositProviderId = z.infer<typeof depositProviderSchema>;
/** The providers whose transaction a connected wallet signs (./wallet.ts). */
export const walletProviderSchema = z.enum(WALLET_PROVIDERS);
export type WalletProviderId = z.infer<typeof walletProviderSchema>;

export const flowSchema = z.enum(["deposit", "wallet"]);
export type Flow = z.infer<typeof flowSchema>;

export const orderRequestSchema = quoteRequestSchema.extend({
  recipient: addressSchema,
  refundTo: addressSchema,
  refundType: refundTypeSchema.default("origin_chain"),
  provider: depositProviderSchema.default("near-intents"),
});
export type OrderRequest = z.input<typeof orderRequestSchema>;

export { orderIdOf, parseOrderId } from "../providers";

export const quoteSchema = z.object({
  provider: providerSchema,
  /** How it settles: a deposit to an address, or a transaction the connected wallet signs. */
  flow: flowSchema,
  /**
   * Whether `receive` is what the provider commits to deliver. Not firm: an estimate (an auction's expected result),
   * ranked a little lower than a firm quote of the same amount.
   */
  firm: z.boolean(),
  /** Everything that leaves the user's wallet, our fee included. */
  send: moneySchema,
  /** What arrives, after every fee (network delivery included). */
  receive: moneySchema,
  /** The least that can arrive: below it the swap is refunded instead. */
  minReceive: moneySchema,
  /** Dollar values of both sides as the provider prices them; their gap is the all-in cost. */
  sendUsd: z.number().nullable(),
  receiveUsd: z.number().nullable(),
  /** Our fee, in basis points of `send`: the only thing we add. No spread, no markup. */
  feeBps: z.number().int().min(0),
  /** The destination chain's network fee for the delivery, already taken off `receive`. */
  deliveryFee: moneySchema.nullable(),
  /** Seconds from sending to delivery: the origin chain's confirmation included, then the provider's estimate. */
  etaSeconds: z.number().nonnegative(),
  quotedAt: timestampSchema,
});
export type Quote = z.infer<typeof quoteSchema>;

/**
 * Every price for one swap the user can take now, the pick first (see the API's ranking), and the best one a connected
 * wallet would unlock when it beats the pick. `quotes` is empty only when `better` is the one route there is.
 */
export const quoteSetSchema = z.object({ quotes: z.array(quoteSchema), better: quoteSchema.nullable() });
export type QuoteSet = z.infer<typeof quoteSetSchema>;

export const orderSchema = quoteSchema.extend({
  /** `<provider>:<id>` (see `orderIdOf`): the order's link and the key to its status. */
  id: z.string().min(1).max(2048),
  provider: depositProviderSchema,
  deposit: z.object({
    address: z.string().min(1),
    /** Some chains (Stellar, XRP, TON…) need this memo with the transfer, or the deposit is not matched. */
    memo: z.string().nullable(),
    /** After this the deposit address stops accepting: what was sent is refunded. */
    deadline: timestampSchema,
  }),
  recipient: z.string(),
  refundTo: z.string(),
  refundType: refundTypeSchema,
  /** The provider's signature over the quote: kept for disputes. */
  signature: z.string(),
});
export type Order = z.infer<typeof orderSchema>;

export const orderStateSchema = z.enum(["awaiting_deposit", "deposit_seen", "incomplete_deposit", "processing", "success", "refunded", "failed"]);
export type OrderState = z.infer<typeof orderStateSchema>;

export const txLinkSchema = z.object({ hash: z.string(), url: z.url().nullable() });
export type TxLink = z.infer<typeof txLinkSchema>;

export const orderStatusSchema = z.object({
  state: orderStateSchema,
  order: orderSchema,
  updatedAt: timestampSchema,
  deposited: moneySchema.nullable(),
  delivered: moneySchema.nullable(),
  refunded: moneySchema.nullable(),
  refundReason: z.string().nullable(),
  depositTxs: z.array(txLinkSchema),
  deliveryTxs: z.array(txLinkSchema),
  /** The order on the provider's own explorer. */
  explorerUrl: z.url(),
});
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const depositNoticeSchema = z.object({ id: z.string().min(1).max(2048), txHash: z.string().min(1).max(256), memo: z.string().max(128).optional() });
export type DepositNotice = z.infer<typeof depositNoticeSchema>;

/** Every non-2xx answer. `field` names the input to fix, when there is one. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(["invalid_request", "not_found", "rate_limited", "unavailable", "internal", "restricted"]),
    message: z.string(),
    field: z.enum(["amount", "recipient"]).optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>["error"];
