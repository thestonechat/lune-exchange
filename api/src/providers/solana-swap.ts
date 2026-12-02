/**
 * What every Solana wallet route that hands us instructions shares (Relay, Mayan): the instructions checked against
 * the programs the provider may call, then compiled into one unsigned v0 transaction for the owner to sign and pay.
 */
import type { WalletSwap } from "@lune-exchange/shared/contracts/wallet";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { ApiFailure } from "../http";
import { rpc } from "../solana";

/** Programs any swap may call besides the provider's own: compute budget, system, token, token-2022, ATA, memo. */
export const COMMON_PROGRAMS = [
  ComputeBudgetProgram.programId.toBase58(),
  SystemProgram.programId.toBase58(),
  TOKEN_PROGRAM_ID.toBase58(),
  TOKEN_2022_PROGRAM_ID.toBase58(),
  ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
];

const refused = () => new ApiFailure("unavailable", "This swap didn't pass Lune's checks, so it was stopped before anything was sent. Try again.");

/** Throws unless every instruction calls one of `programs` (base58). */
export function checkPrograms(instructions: readonly TransactionInstruction[], programs: readonly string[]) {
  if (instructions.length === 0 || instructions.some((ix) => !programs.includes(ix.programId.toBase58()))) throw refused();
}

/** Lookup tables by address, as the RPC has them; a missing one fails the build. */
export async function lookupTables(addresses: readonly string[]): Promise<AddressLookupTableAccount[]> {
  return Promise.all(
    addresses.map(async (address) => {
      const { value } = await rpc().getAddressLookupTable(new PublicKey(address));
      if (!value) throw new ApiFailure("unavailable", "Solana isn't answering right now. Try again in a moment.");
      return value;
    }),
  );
}

/**
 * One unsigned v0 transaction: `owner` pays and signs, with a fresh blockhash. A swap needing another signer can't be
 * sent from a wallet alone, and is refused.
 */
export async function solanaTransaction(
  owner: string,
  instructions: TransactionInstruction[],
  tables: AddressLookupTableAccount[] = [],
): Promise<Pick<Extract<WalletSwap, { kind: "solana" }>, "transaction" | "lastValidBlockHeight">> {
  const payer = new PublicKey(owner);
  const others = instructions.flatMap((ix) => ix.keys.filter((k) => k.isSigner && !k.pubkey.equals(payer)));
  if (others.length > 0) throw refused();
  try {
    const { blockhash, lastValidBlockHeight } = await rpc().getLatestBlockhash();
    const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message(tables);
    return { transaction: Buffer.from(new VersionedTransaction(message).serialize()).toString("base64"), lastValidBlockHeight };
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    console.error("Solana swap build failed", error instanceof Error ? error.message : error);
    throw new ApiFailure("unavailable", "Solana isn't answering right now. Try again in a moment.");
  }
}
