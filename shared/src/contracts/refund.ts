/**
 * Sending on a refund that came back on the chain sent from. A Relay order made without a wallet on that chain
 * refunds to a key the browser made for it (an address on the origin chain, in the deposited native coin; see
 * web/src/lib/origin-refund-key.ts). Only the browser holds the secret (in the order's link and its own storage); our
 * server never sees it.
 *
 * The browser builds and signs the transfer itself, from the numbers /refund/prepare gives it and the address the
 * user typed; we only read the chain and relay the signed transfer, after checking it's exactly one plain transfer of
 * the native coin from the key to that address.
 *
 *   GET  /refund/balance?chain=<chain id>&address=<key address> → RefundBalance  what the key's address holds
 *   POST /refund/prepare RefundPrepareRequest                    → RefundPrepared what the transfer needs (fees, nonce…)
 *   POST /refund/send    RefundSend                              → RefundSent     the signed transfer, broadcast
 *
 * A native refund pays its own network fee: the transfer sends the balance less the most the fee can be (EVM:
 * gasLimit × maxFeePerGas + l1Fee; Solana: fee). What the fee doesn't use stays at the key's address.
 */
import { z } from "zod";
import { addressSchema } from "./quote";
import { baseUnitsSchema, moneySchema } from "./tokens";

/** Our chain id ("base", "sol"): EVM chains we take wallet payments on, and Solana. */
const chainIdSchema = z.string().min(1).max(32);

export const refundBalanceQuerySchema = z.object({ chain: chainIdSchema, address: addressSchema });
export const refundBalanceSchema = z.object({ balance: moneySchema });
export type RefundBalance = z.infer<typeof refundBalanceSchema>;

export const refundPrepareRequestSchema = z.object({
  chain: chainIdSchema,
  /** The refund key's address. */
  from: addressSchema,
  /** Where the user wants the refund sent. */
  to: addressSchema,
});
export type RefundPrepareRequest = z.infer<typeof refundPrepareRequestSchema>;

/** An EIP-1559 transfer (type 2, no data). All amounts in wei. */
export const evmRefundPreparedSchema = z.object({
  kind: z.literal("evm"),
  /** The EIP-155 chain id. */
  chainId: z.number().int().positive(),
  nonce: z.number().int().min(0),
  gasLimit: baseUnitsSchema,
  maxFeePerGas: baseUnitsSchema,
  maxPriorityFeePerGas: baseUnitsSchema,
  /** The most the L1 data fee can be on rollups that charge it on top of gas (OP Stack, Scroll); "0" elsewhere. */
  l1Fee: baseUnitsSchema,
  balance: baseUnitsSchema,
});
export type EvmRefundPrepared = z.infer<typeof evmRefundPreparedSchema>;

/** A legacy Solana transaction: a compute budget, then one System Program transfer. Amounts in lamports. */
export const solanaRefundPreparedSchema = z.object({
  kind: z.literal("solana"),
  blockhash: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  lastValidBlockHeight: z.number().int().min(0),
  computeUnitLimit: z.number().int().positive(),
  /** Priority fee, micro-lamports per compute unit. */
  computeUnitPrice: baseUnitsSchema,
  /** The whole fee: 5000 per signature plus the priority fee. */
  fee: baseUnitsSchema,
  balance: baseUnitsSchema,
});
export type SolanaRefundPrepared = z.infer<typeof solanaRefundPreparedSchema>;

export const refundPreparedSchema = z.discriminatedUnion("kind", [evmRefundPreparedSchema, solanaRefundPreparedSchema]);
export type RefundPrepared = z.infer<typeof refundPreparedSchema>;

export const refundSendSchema = refundPrepareRequestSchema.extend({
  /** The signed transaction: 0x hex on EVM chains, base64 on Solana. */
  signed: z.string().min(1).max(4096),
});
export type RefundSend = z.infer<typeof refundSendSchema>;

export const refundSentSchema = z.object({ hash: z.string(), url: z.url() });
export type RefundSent = z.infer<typeof refundSentSchema>;
