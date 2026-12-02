/**
 * What a connected wallet signs: the deposit transfer for an order ("Pay with wallet", from a Solana or an EVM wallet),
 * or a whole swap on a wallet route (Relay, Jupiter, KyberSwap, Mayan). Transactions come back unsigned; the wallet
 * signs and broadcasts them.
 *
 *   POST /solana/deposit  SolanaDepositRequest → SolanaDeposit
 *   POST /evm/deposit     EvmDepositRequest    → EvmDeposit
 *   POST /wallet/swap     WalletSwapRequest    → WalletSwap         a fresh quote and its transaction(s), checked
 *   GET  /wallet/status?id=<wallet swap id>    → WalletSwapStatus
 *   GET  /jupiter/status?sig=<signature>&until=<block height> → WalletSwapStatus   (Jupiter's, as before)
 *
 * The server reads the order from the provider (amount, token, deposit address), so the browser can't ask for a
 * transfer that doesn't match it. A wallet route's transaction is decoded and checked on the server before it is
 * returned: the chain, the sender, the contract it calls, the token that comes out and who receives it.
 */
import { z } from "zod";
import { addressSchema, quoteRequestSchema, quoteSchema, walletProviderSchema } from "./quote";
import { moneySchema } from "./tokens";

const solanaAddressSchema = z.string().min(32).max(44);

/** An order id (`<provider>:<id>`, see quote.ts `orderIdOf`). */
const orderIdSchema = z.string().min(1).max(2048);

export const solanaDepositRequestSchema = z.object({
  /** The order. */
  id: orderIdSchema,
  /** The connected wallet that pays (and signs). */
  owner: solanaAddressSchema,
});
export type SolanaDepositRequest = z.infer<typeof solanaDepositRequestSchema>;

export const solanaDepositSchema = z.object({ transaction: z.base64() });
export type SolanaDeposit = z.infer<typeof solanaDepositSchema>;

const evmAddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
/** A JSON-RPC quantity ("0x0", "0x1bc16d674ec80000"), and bytes ("0xa9059cbb…"). */
const quantitySchema = z.string().regex(/^0x(?:0|[1-9a-f][0-9a-f]*)$/);
const bytesSchema = z.string().regex(/^0x(?:[0-9a-f]{2})*$/);

export const evmDepositRequestSchema = z.object({ id: orderIdSchema, owner: evmAddressSchema });
export type EvmDepositRequest = z.infer<typeof evmDepositRequestSchema>;

/** A chain as `wallet_addEthereumChain` takes it (EIP-3085), for a wallet that doesn't know it yet. */
export const evmChainSchema = z.object({
  chainId: quantitySchema,
  chainName: z.string(),
  nativeCurrency: z.object({ name: z.string(), symbol: z.string(), decimals: z.number().int() }),
  rpcUrls: z.array(z.url()).min(1),
  blockExplorerUrls: z.array(z.url()),
});
export type EvmChain = z.infer<typeof evmChainSchema>;

/** For `eth_sendTransaction` as is: the native coin to the deposit address, or an ERC-20 `transfer` to it. Gas is the wallet's. */
export const evmTransactionSchema = z.object({
  from: evmAddressSchema,
  to: evmAddressSchema,
  value: quantitySchema,
  data: bytesSchema.optional(),
  /** Pinned: a wallet refuses it on any other chain. */
  chainId: quantitySchema,
});
export type EvmTransaction = z.infer<typeof evmTransactionSchema>;

/** The deposit transfer, and the chain to send it on (switched to, or added first). */
export const evmDepositSchema = z.object({ chain: evmChainSchema, transaction: evmTransactionSchema });
export type EvmDeposit = z.infer<typeof evmDepositSchema>;

export const walletSwapRequestSchema = quoteRequestSchema.pick({ from: true, to: true, amount: true }).extend({
  provider: walletProviderSchema.default("jupiter"),
  /** The connected wallet that sends `from` and signs. */
  owner: addressSchema,
  /** Who receives; the owner when left out. */
  recipient: addressSchema.optional(),
});
export type WalletSwapRequest = z.input<typeof walletSwapRequestSchema>;

/** An exact-amount ERC-20 `approve` the swap needs first: never more than it spends. */
export const evmApprovalSchema = z.object({
  token: evmAddressSchema,
  spender: evmAddressSchema,
  amount: z.string().regex(/^\d+$/),
  transaction: evmTransactionSchema,
});
export type EvmApproval = z.infer<typeof evmApprovalSchema>;

export const walletSwapSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("solana"),
    quote: quoteSchema,
    transaction: z.base64(),
    /** After this block the transaction can no longer land: the swap didn't happen. */
    lastValidBlockHeight: z.number().int().nonnegative(),
    /** What the status lookup follows instead of the signature (Relay's request id), when the provider has one. */
    track: z.string().max(128).nullable(),
  }),
  z.object({
    kind: z.literal("evm"),
    quote: quoteSchema,
    chain: evmChainSchema,
    /** Sent and confirmed first, when the wallet hasn't allowed the spender enough yet. */
    approval: evmApprovalSchema.nullable(),
    transaction: evmTransactionSchema,
    track: z.string().max(128).nullable(),
  }),
]);
export type WalletSwap = z.infer<typeof walletSwapSchema>;

/** Wallet swap ids: `<provider>:<chain id>:<transaction hash, or the provider's tracking id>`. */
export { parseWalletSwapId, walletSwapIdOf } from "../providers";

export const walletSwapStatusQuerySchema = z.object({ sig: z.string().min(64).max(100), until: z.coerce.number().int().nonnegative() });
export const walletStatusQuerySchema = z.object({ id: z.string().min(1).max(256) });

export const walletSwapStatusSchema = z.object({
  /**
   * `expired`: never landed before its last valid block, so nothing moved. `refunded`: a cross-chain route couldn't
   * deliver and sent what left the wallet back to it.
   */
  state: z.enum(["processing", "success", "failed", "expired", "refunded"]),
  /** What left and arrived in the signer's wallet, read from the confirmed transaction (null where unknown). */
  sent: moneySchema.nullable(),
  received: moneySchema.nullable(),
  owner: z.string().nullable(),
  /** Who the swap delivered to, when the provider says (it can differ from the signer). */
  recipient: z.string().nullable().optional(),
  explorerUrl: z.url(),
});
export type WalletSwapStatus = z.infer<typeof walletSwapStatusSchema>;
