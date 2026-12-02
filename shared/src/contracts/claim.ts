/**
 * Claiming a refund that waits in NEAR Intents. An order made without a wallet on the chain sent from refunds to a key
 * the browser made for it (`refundType: "intents"`): a fresh ed25519 key whose NEAR Intents account is its public key in
 * hex. Only the browser holds the secret (in the order's link and its own storage); our server never sees it.
 *
 * A claim is an ordinary 1Click order paid from that account: the browser asks for it, checks the transfer it is given
 * to sign (the token, the amount, where it goes), signs it itself and hands back only the signature.
 *
 *   GET  /claim/balance?account=<hex>&asset=<id> → ClaimBalance   what the account holds of the refunded token
 *   POST /claim/quote   ClaimQuoteRequest       → Quote           a price to show (reserves nothing)
 *   POST /claim         ClaimRequest            → Claim           a firm order and the transfer to sign for it
 *   POST /claim/submit  ClaimSubmit             → ClaimSubmitted  the signed transfer: the claim starts
 *
 * Its progress is the order's: GET /order?id=<claim.order.deposit.address>. If it fails, the funds go back to the same
 * account, to claim again.
 */
import { z } from "zod";
import { addressSchema, orderSchema } from "./quote";
import { moneySchema, positiveBaseUnitsSchema } from "./tokens";

/** A refund key's NEAR Intents account: its ed25519 public key, in lowercase hex. */
export const refundAccountSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const claimBalanceQuerySchema = z.object({ account: refundAccountSchema, asset: z.string().min(1).max(256) });
export const claimBalanceSchema = z.object({ balance: moneySchema });
export type ClaimBalance = z.infer<typeof claimBalanceSchema>;

export const claimQuoteRequestSchema = z.object({
  account: refundAccountSchema,
  /** The refunded token (what the account holds) and the token to receive it as: the same one, or any other we offer. */
  from: z.string().min(1).max(256),
  to: z.string().min(1).max(256),
  /** The whole balance, in `from`'s base units. */
  amount: positiveBaseUnitsSchema,
  /** Optional for a price: without one, a placeholder on `to`'s chain is used. */
  recipient: addressSchema.optional(),
});
export type ClaimQuoteRequest = z.infer<typeof claimQuoteRequestSchema>;

export const claimRequestSchema = claimQuoteRequestSchema.extend({ recipient: addressSchema });
export type ClaimRequest = z.infer<typeof claimRequestSchema>;

/** A NEAR Intents payload signed with a raw ed25519 key: the signature covers the payload's UTF-8 bytes. */
export const signedIntentSchema = z.object({
  standard: z.literal("raw_ed25519"),
  payload: z.string().min(1).max(4096),
  public_key: z.string().regex(/^ed25519:[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  signature: z.string().regex(/^ed25519:[1-9A-HJ-NP-Za-km-z]{64,88}$/),
});
export type SignedIntent = z.infer<typeof signedIntentSchema>;

export const claimSchema = z.object({
  /** The claim's order: its deposit address is where the transfer goes, and its id for the status. */
  order: orderSchema,
  /** The transfer to sign, unsigned: `payload` is a JSON string. */
  intent: z.object({ standard: z.literal("raw_ed25519"), payload: z.string() }),
});
export type Claim = z.infer<typeof claimSchema>;

export const claimSubmitSchema = z.object({ signed: signedIntentSchema });
export type ClaimSubmit = z.infer<typeof claimSubmitSchema>;

export const claimSubmittedSchema = z.object({ intentHash: z.string().nullable() });
export type ClaimSubmitted = z.infer<typeof claimSubmittedSchema>;
