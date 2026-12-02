/**
 * Where a NEAR Intents refund goes. 1Click needs it when the order is made, and the user never types it:
 *   1. A connected wallet on the chain sent from (the Solana one on Solana, the EVM one on any EVM chain): the refund
 *      goes straight back to it.
 *   2. Otherwise a key the browser makes for this one order (./refund-key.ts): the refund waits in its NEAR Intents
 *      account, and only if one happens does the order's page ask where to send it.
 * Chains 1Click refunds only on-chain (Hyperliquid) can't take a key: the receive address stands in when one key controls
 * it on both chains (EVM to EVM). Otherwise there is nowhere safe for a refund, and the swap can't start.
 */
import { CHAINS, isAddress, isEvmChain, sameKeyFamily } from "@lune-exchange/shared/chains";

export type RefundPlan = { type: "origin_chain"; address: string } | { type: "intents" } | null;

/** The connected wallets' addresses: one Solana wallet, one EVM wallet. */
export type ConnectedWallets = { solana: string | null; evm: string | null };

/** The connected wallet that holds an address on `chain`, if any: the same EVM address holds on every EVM chain. */
export const walletOn = (chain: string, wallets: ConnectedWallets): string | null =>
  chain === "sol" ? wallets.solana : isEvmChain(chain) ? wallets.evm : null;

export function refundPlan({
  from,
  to,
  wallets,
  recipient,
}: {
  /** The chains sent from and received on. */
  from: string;
  to: string;
  wallets: ConnectedWallets;
  recipient: string;
}): RefundPlan {
  const own = walletOn(from, wallets);
  if (own) return { type: "origin_chain", address: own };
  if (!CHAINS[from]?.refundsOnChain) return { type: "intents" };
  return sameKeyFamily(from, to) && isAddress(to, recipient) ? { type: "origin_chain", address: recipient } : null;
}
