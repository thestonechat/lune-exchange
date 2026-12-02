/**
 * Our chains and tokens as Relay names them, Relay's own contracts, and where its transactions are shown. Chain ids,
 * protocol names and native-currency addresses are from GET https://api.relay.link/chains (checked live Nov 30 2026).
 */
import { CHAINS } from "@lune-exchange/shared/chains";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { NETWORKS } from "../evm";
import { evmTxUrl } from "./evm-swap";

export type RelayVm = "evm" | "svm" | "bvm" | "tvm";
export type RelayChain = { id: number; protocol: string; vm: RelayVm; native: string };

const EVM_NATIVE = "0x0000000000000000000000000000000000000000";

/** Our EVM chains Relay routes, by its protocol name (its EIP-155 id is ours). Relay has no ADI Chain. */
const EVM_PROTOCOL: Record<string, string> = {
  eth: "ethereum",
  base: "base",
  arb: "arbitrum",
  op: "optimism",
  bsc: "bnb",
  pol: "polygon",
  avax: "avalanche",
  gnosis: "gnosis",
  bera: "berachain",
  monad: "monad",
  scroll: "scroll",
  plasma: "plasma",
  xlayer: "xlayer",
  hood: "robinhood",
};

export const RELAY_CHAINS: Record<string, RelayChain> = {
  ...Object.fromEntries(
    Object.entries(EVM_PROTOCOL).flatMap(([chain, protocol]) => {
      const id = CHAINS[chain]?.evmChainId;
      return id && NETWORKS[chain] ? [[chain, { id, protocol, vm: "evm" as const, native: EVM_NATIVE }]] : [];
    }),
  ),
  sol: { id: 792703809, protocol: "solana", vm: "svm", native: "11111111111111111111111111111111" },
  btc: { id: 8253038, protocol: "bitcoin", vm: "bvm", native: "bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8" },
  tron: { id: 728126428, protocol: "tron", vm: "tvm", native: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb" },
};

/** Where a wallet can send from: an EVM chain we can build transactions on, or Solana. */
export const isOrigin = (chain: string) => RELAY_CHAINS[chain]?.vm === "evm" || chain === "sol";
export const isDestination = (chain: string) => chain in RELAY_CHAINS;

/** A token as Relay's `(chainId, currency)`; null on a chain Relay doesn't route. */
export function currencyOf(token: Token): { chainId: number; currency: string } | null {
  const chain = RELAY_CHAINS[token.chain.id];
  return chain ? { chainId: chain.id, currency: token.contract ?? chain.native } : null;
}

/** Addresses compare without case on EVM chains (Relay answers in lowercase) and exactly everywhere else. */
export const sameAddress = (chain: string, a: string, b: string) => (RELAY_CHAINS[chain]?.vm === "evm" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Whether Relay's `(chainId, address)` is `token`. */
export function isToken(token: Token, currency: { chainId: number; address: string }) {
  const ours = currencyOf(token);
  return !!ours && ours.chainId === currency.chainId && sameAddress(token.chain.id, ours.currency, currency.address);
}

export const chainOfRelayId = (id: number) => Object.entries(RELAY_CHAINS).find(([, chain]) => chain.id === id)?.[0] ?? null;

/**
 * The one Relay contract a wallet transaction may call, the same address on every EVM chain above (GET /chains
 * `protocol.v2.depository`, checked live on each Nov 30 2026): the depository a cross-chain deposit pays. Relay's
 * routers (same-chain swaps, swaps before a deposit) run calls we can't check, so we never pass them on.
 */
export const DEPOSITORY = "0x4cd00e387622c35bddb9b4c962c136462338bc31";
/** Relay's depository program on Solana (GET /chains, solana `protocol.v2.depository`). */
export const SOLANA_DEPOSITORY = "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2";

/** A request on Relay's own explorer. */
export const relayExplorerUrl = (requestId: string) => `https://relay.link/transaction/${requestId}`;

/** A transaction on its chain's explorer, by Relay's chain id; null on a chain we don't know. */
export function txUrl(relayChainId: number, hash: string): string | null {
  const chain = chainOfRelayId(relayChainId);
  if (!chain) return null;
  if (chain === "sol") return `https://solscan.io/tx/${hash}`;
  if (chain === "btc") return `https://mempool.space/tx/${hash}`;
  if (chain === "tron") return `https://tronscan.org/#/transaction/${hash}`;
  return evmTxUrl(chain, hash);
}
