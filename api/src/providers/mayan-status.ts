/**
 * Where a Mayan swap stands, from its source transaction: Mayan's explorer API (https://docs.mayan.finance/build/track-transactions)
 * once it has indexed the order, else the transaction itself (failed, or still on its way).
 */

import type { Money, Token } from "@lune-exchange/shared/contracts/tokens";
import { parseUnits } from "@lune-exchange/shared/contracts/units";
import type { WalletSwapStatus } from "@lune-exchange/shared/contracts/wallet";
import { z } from "zod";
import { getCatalog } from "../catalog";
import { ApiFailure } from "../http";
import { WSOL, walletSwapStatus } from "../wallet-swap-status";
import { evmTxStatus } from "./evm-swap";
import { MAYAN_CHAINS, ZERO_ADDRESS } from "./mayan-quote";
import { upstream } from "./upstream";

const EXPLORER_API = "https://explorer-api.mayan.finance/v3";
/** The swap's page on Mayan's explorer (its /swap/<hash> redirects there). */
export const explorerUrl = (ref: string) => `https://explorer.mayan.finance/tx/${ref}`;

const text = z.string().nullish();
/** Amounts as Mayan's explorer writes them, decimal strings; chains by Wormhole id. Every field is always present. */
const swapSchema = z.looseObject({
  /** INPROGRESS until final: COMPLETED or REFUNDED. */
  clientStatus: z.string(),
  trader: text,
  /** Who the order delivers to, as written on its destination chain. */
  destAddress: text,
  fromTokenChain: text,
  fromTokenAddress: text,
  fromAmount: text,
  toTokenChain: text,
  toTokenAddress: text,
  toAmount: text,
  refundChain: text,
  refundTokenAddress: text,
  refundAmount: text,
});
export type MayanSwap = z.infer<typeof swapSchema>;

const notFound = () => new ApiFailure("not_found", "We can't find this swap. Check the link.");
/** A source transaction: a Solana signature, an EVM hash. */
const refOn = (chain: string) => (chain === "sol" ? /^[1-9A-HJ-NP-Za-km-z]{64,90}$/ : /^0x[0-9a-fA-F]{64}$/);

/** An amount on a Wormhole chain in one of our tokens, or null when the chain, token or amount isn't ours to read. */
function moneyOf(
  tokens: readonly Token[],
  wormhole: string | null | undefined,
  address: string | null | undefined,
  amount: string | null | undefined,
): Money | null {
  const chain = Object.keys(MAYAN_CHAINS).find((id) => String(MAYAN_CHAINS[id]?.wormhole) === wormhole);
  if (!chain || !address || !amount) return null;
  // Mayan writes a native coin as the zero address, and SOL sent from Solana as its wrapped mint.
  const native = address === ZERO_ADDRESS || (chain === "sol" && address === WSOL);
  const token = tokens.find(
    (t) =>
      t.chain.id === chain &&
      (native ? t.contract === null : t.contract !== null && (chain === "sol" ? t.contract === address : t.contract.toLowerCase() === address.toLowerCase())),
  );
  try {
    return token ? { token, amount: parseUnits(amount, token.decimals).toString() } : null;
  } catch {
    return null;
  }
}

/** Mayan's record of a swap in our terms: what left, and what arrived (or came back, refunded). */
export function toStatus(swap: MayanSwap, ref: string, tokens: readonly Token[]): WalletSwapStatus {
  const state = swap.clientStatus === "COMPLETED" ? "success" : swap.clientStatus === "REFUNDED" ? "refunded" : "processing";
  const received =
    state === "success"
      ? moneyOf(tokens, swap.toTokenChain, swap.toTokenAddress, swap.toAmount)
      : state === "refunded"
        ? moneyOf(tokens, swap.refundChain, swap.refundTokenAddress, swap.refundAmount)
        : null;
  return {
    state,
    sent: moneyOf(tokens, swap.fromTokenChain, swap.fromTokenAddress, swap.fromAmount),
    received,
    owner: swap.trader ?? null,
    recipient: swap.destAddress ?? null,
    explorerUrl: explorerUrl(ref),
  };
}

const NOT_SEEN = new ApiFailure("not_found", "This swap hasn't shown up yet.");

export async function mayanStatus(chain: string, ref: string): Promise<WalletSwapStatus> {
  if (!MAYAN_CHAINS[chain] || !refOn(chain).test(ref)) throw notFound();
  const swap = await upstream("Mayan", `${EXPLORER_API}/swap/trx/${ref}`, swapSchema, {
    refuse: (status) => (status === 404 ? NOT_SEEN : new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.")),
  }).catch((error: unknown) => {
    if (error === NOT_SEEN) return null;
    throw error;
  });
  if (swap) {
    const tokens = await getCatalog().then(
      (catalog) => [...catalog.byId.values()],
      () => [],
    );
    return toStatus(swap, ref, tokens);
  }
  // Not indexed yet (seconds after sending): unless the transaction failed, the swap is on its way.
  const sent = chain === "sol" ? await walletSwapStatus(ref, Number.MAX_SAFE_INTEGER) : await evmTxStatus(chain, ref);
  return { sent: null, received: null, owner: sent.owner, explorerUrl: sent.explorerUrl, state: sent.state === "failed" ? "failed" : "processing" };
}
