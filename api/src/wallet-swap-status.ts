/**
 * Where a wallet-signed swap stands, from its signature alone: not seen yet (or never, once its last valid block has
 * passed), failed, or landed, with what left and arrived in the signer's wallet read from the transaction itself.
 */

import type { Money, Token } from "@lune-exchange/shared/contracts/tokens";
import type { WalletSwapStatus } from "@lune-exchange/shared/contracts/wallet";
import type { ParsedTransactionMeta, TransactionResponse, VersionedTransactionResponse } from "@solana/web3.js";
import { getCatalog } from "./catalog";
import { ApiFailure } from "./http";
import { rpc } from "./solana";

export const WSOL = "So11111111111111111111111111111111111111112";
const explorerUrl = (sig: string) => `https://solscan.io/tx/${sig}`;

type Meta = NonNullable<VersionedTransactionResponse["meta"]> | NonNullable<TransactionResponse["meta"]> | ParsedTransactionMeta;

/**
 * Each asset's net change for `owner` (index 0, the fee payer), by mint; native SOL counts as wrapped SOL. SOL is
 * counted before the network fee and the rent of token accounts the swap opened, so it reads as the swap moved it.
 */
export function balanceChanges(meta: Meta, owner: string): Map<string, bigint> {
  const changes = new Map<string, bigint>();
  const add = (mint: string, delta: bigint) => changes.set(mint, (changes.get(mint) ?? 0n) + delta);
  const pre = (meta.preTokenBalances ?? []).filter((b) => b.owner === owner);
  const post = (meta.postTokenBalances ?? []).filter((b) => b.owner === owner);
  for (const b of pre) add(b.mint, -BigInt(b.uiTokenAmount.amount));
  for (const b of post) add(b.mint, BigInt(b.uiTokenAmount.amount));
  let sol = BigInt(meta.postBalances[0] ?? 0) - BigInt(meta.preBalances[0] ?? 0) + BigInt(meta.fee);
  for (const b of post) if (!pre.some((p) => p.accountIndex === b.accountIndex)) sol += BigInt(meta.postBalances[b.accountIndex] ?? 0);
  add(WSOL, sol);
  return changes;
}

async function solanaToken(mint: string): Promise<Token | null> {
  const tokens = (await getCatalog()).byId.values();
  for (const t of tokens) if (t.chain.id === "sol" && (t.contract === mint || (t.contract === null && mint === WSOL))) return t;
  return null;
}

async function money(entry: [string, bigint] | undefined): Promise<Money | null> {
  if (!entry) return null;
  const token = await solanaToken(entry[0]);
  return token && { token, amount: (entry[1] < 0n ? -entry[1] : entry[1]).toString() };
}

export async function walletSwapStatus(sig: string, until: number): Promise<WalletSwapStatus> {
  const base = { sent: null, received: null, owner: null, explorerUrl: explorerUrl(sig) };
  try {
    const { value } = await rpc().getSignatureStatus(sig, { searchTransactionHistory: true });
    if (!value) return { ...base, state: (await rpc().getBlockHeight("confirmed")) > until ? "expired" : "processing" };
    if (value.err) return { ...base, state: "failed" };
    if (value.confirmationStatus === "processed") return { ...base, state: "processing" };
    const tx = await rpc().getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx?.meta) return { ...base, state: "processing" };
    const owner = tx.transaction.message.staticAccountKeys[0]?.toBase58() ?? null;
    const changes = [...(owner ? balanceChanges(tx.meta, owner) : new Map<string, bigint>())]
      .filter(([, d]) => d !== 0n)
      .sort((a, b) => (a[1] < b[1] ? -1 : 1));
    const [sent, received] = await Promise.all([money(changes.find(([, d]) => d < 0n)), money(changes.findLast(([, d]) => d > 0n))]);
    return { ...base, state: "success", owner, sent, received };
  } catch (error) {
    console.error("Wallet swap status failed", error instanceof Error ? error.message : error);
    throw new ApiFailure("unavailable", "Solana isn't answering right now. Trying again…");
  }
}
