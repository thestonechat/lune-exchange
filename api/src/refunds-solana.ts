/**
 * Origin-chain refunds on Solana (see ./refunds.ts): the key's account pays its own fee (5000 lamports for its one
 * signature plus a small priority fee) and sends the rest, closing at 0 lamports. Solana won't leave the payer with
 * less than rent exemption unless it's 0, nor open a new account with less, so what's sent must be at least that much.
 */
import type { SolanaRefundPrepared } from "@lune-exchange/shared/contracts/refund";
import { ComputeBudgetInstruction, ComputeBudgetProgram, type PublicKey, SystemInstruction, SystemProgram, Transaction } from "@solana/web3.js";
import { ApiFailure } from "./http";
import { priorityPrice, rpc } from "./solana";

/** The fee for each signature. */
const SIGNATURE_FEE = 5_000n;
/** A System Program transfer uses 150 compute units, each compute budget instruction 150 more: measured 450. */
export const REFUND_UNITS = 1_000;

const solscan = (signature: string) => `https://solscan.io/tx/${signature}`;

export async function solanaBalance(address: PublicKey): Promise<bigint> {
  return BigInt(await rpc().getBalance(address));
}

/** The transfer's numbers, for a key holding `balance` (> 0). */
export async function prepareSolanaRefund(from: PublicKey, to: PublicKey, balance: bigint): Promise<SolanaRefundPrepared> {
  const [{ blockhash, lastValidBlockHeight }, price, rent] = await Promise.all([
    rpc().getLatestBlockhash(),
    priorityPrice([from, to]),
    rpc().getMinimumBalanceForRentExemption(0),
  ]);
  const fee = SIGNATURE_FEE + (BigInt(REFUND_UNITS) * BigInt(price) + 999_999n) / 1_000_000n;
  if (balance < fee + BigInt(rent))
    throw new ApiFailure("invalid_request", `This is too little to send on Solana: at least ${rent / 1e9} SOL has to be left after the fee.`);
  return {
    kind: "solana",
    blockhash,
    lastValidBlockHeight,
    computeUnitLimit: REFUND_UNITS,
    computeUnitPrice: price.toString(),
    fee: fee.toString(),
    balance: balance.toString(),
  };
}

/**
 * The signed refund, if it is a legacy transaction signed by the key at `from` alone, holding exactly one System Program
 * transfer from it to `to` and at most a compute unit limit and price besides; how to broadcast it.
 */
export function checkSolanaRefund(from: PublicKey, to: PublicKey, signed: string) {
  const notTransfer = new ApiFailure("invalid_request", "This isn't a refund transfer.");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signed)) throw notTransfer;
  const bytes = Buffer.from(signed, "base64");
  try {
    const tx = Transaction.from(bytes);
    if (tx.signatures.length !== 1 || !tx.feePayer?.equals(from) || !tx.verifySignatures(true)) throw notTransfer;
    const budget = new Set<string>();
    let transfers = 0;
    for (const ix of tx.instructions) {
      if (ix.programId.equals(ComputeBudgetProgram.programId)) {
        const type = ComputeBudgetInstruction.decodeInstructionType(ix);
        if ((type !== "SetComputeUnitLimit" && type !== "SetComputeUnitPrice") || budget.has(type)) throw notTransfer;
        budget.add(type);
        continue;
      }
      if (!ix.programId.equals(SystemProgram.programId) || SystemInstruction.decodeInstructionType(ix) !== "Transfer") throw notTransfer;
      const transfer = SystemInstruction.decodeTransfer(ix);
      if (!transfer.fromPubkey.equals(from) || !transfer.toPubkey.equals(to) || transfer.lamports <= 0n) throw notTransfer;
      transfers++;
    }
    if (transfers !== 1) throw notTransfer;
  } catch {
    throw notTransfer;
  }
  return {
    recipient: to.toBase58(),
    send: () => rpc().sendRawTransaction(bytes, { preflightCommitment: "confirmed" }),
    url: solscan,
  };
}
