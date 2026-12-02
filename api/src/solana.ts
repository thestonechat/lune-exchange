/**
 * The deposit as a Solana transaction: the order's exact amount from the payer to the deposit address, which a
 * connected wallet signs and sends. Native SOL is a system transfer; a token is a checked transfer into the deposit
 * address's token account, opened first if needed (the payer funds it, as any wallet send to a new address would).
 */

import type { Order } from "@lune-exchange/shared/contracts/quote";
import type { SolanaDeposit } from "@lune-exchange/shared/contracts/wallet";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { env } from "./env";
import { ApiFailure } from "./http";

/** Enough for opening a token account and one transfer. */
const COMPUTE_UNITS = 80_000;
/** Priority fee bounds, micro-lamports per unit: at most 0.000016 SOL a deposit. */
const MIN_PRICE = 10_000;
const MAX_PRICE = 200_000;

let connection: Connection | null = null;
export const rpc = () => {
  connection ??= new Connection(env().SOLANA_RPC_URL, { commitment: "confirmed" });
  return connection;
};

export function key(text: string, what: string): PublicKey {
  try {
    return new PublicKey(text);
  } catch {
    throw new ApiFailure("invalid_request", `This is not a Solana ${what}.`);
  }
}

/** The transfer itself, given the token program that owns the mint (null for native SOL). */
export function depositInstructions(order: Pick<Order, "send" | "deposit">, payer: PublicKey, tokenProgram: PublicKey | null): TransactionInstruction[] {
  const to = key(order.deposit.address, "deposit address");
  const amount = BigInt(order.send.amount);
  const { contract, decimals } = order.send.token;
  if (!contract || !tokenProgram) return [SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: amount })];
  const mint = key(contract, "token");
  const source = getAssociatedTokenAddressSync(mint, payer, true, tokenProgram);
  const destination = getAssociatedTokenAddressSync(mint, to, true, tokenProgram);
  return [
    createAssociatedTokenAccountIdempotentInstruction(payer, destination, to, mint, tokenProgram),
    createTransferCheckedInstruction(source, mint, destination, payer, amount, decimals, [], tokenProgram),
  ];
}

async function tokenProgramOf(mint: string): Promise<PublicKey> {
  const account = await rpc().getAccountInfo(key(mint, "token"));
  if (account?.owner.equals(TOKEN_PROGRAM_ID)) return TOKEN_PROGRAM_ID;
  if (account?.owner.equals(TOKEN_2022_PROGRAM_ID)) return TOKEN_2022_PROGRAM_ID;
  throw new ApiFailure("invalid_request", "This token can't be sent from a wallet here. Send it manually instead.");
}

/** The median recent priority fee, bounded: enough to land without overpaying. */
export async function priorityPrice(accounts: PublicKey[]): Promise<number> {
  const recent = await rpc()
    .getRecentPrioritizationFees({ lockedWritableAccounts: accounts })
    .catch(() => []);
  const fees = recent.map((r) => r.prioritizationFee).sort((a, b) => a - b);
  const median = fees[Math.floor(fees.length / 2)] ?? MIN_PRICE;
  return Math.min(MAX_PRICE, Math.max(MIN_PRICE, median));
}

/** The deposit for an order still taking one (see swaps.ts `solanaDeposit`, which reads it from its provider). */
export async function buildSolanaDeposit(order: Order, owner: string): Promise<SolanaDeposit> {
  const payer = key(owner, "wallet");
  if (order.send.token.chain.id !== "sol") throw new ApiFailure("invalid_request", "This swap isn't paid on Solana.");
  try {
    const program = order.send.token.contract ? await tokenProgramOf(order.send.token.contract) : null;
    const transfer = depositInstructions(order, payer, program);
    const [price, { blockhash }] = await Promise.all([priorityPrice([payer]), rpc().getLatestBlockhash()]);
    const instructions = [
      ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price }),
      ...transfer,
    ];
    const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message();
    return { transaction: Buffer.from(new VersionedTransaction(message).serialize()).toString("base64") };
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    console.error("Solana deposit build failed", error instanceof Error ? error.message : error);
    throw new ApiFailure("unavailable", "Solana isn't answering right now. Try again, or send manually.");
  }
}
