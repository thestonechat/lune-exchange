/**
 * The chains we offer, keyed by 1Click's `blockchain` id. For each: how it's named, its logo, how to recognise an
 * address on it (a first check in the browser; 1Click checks again), and a valid address to price with while the
 * user hasn't typed one (dry quotes need one; nothing is ever sent to it).
 *
 * A chain 1Click lists but this table doesn't is not offered: we only take addresses we can check.
 */
import type { Chain } from "./contracts/tokens";

export type ChainInfo = {
  name: string;
  /** The chain's own coin: shown without a chain badge (BTC on Bitcoin), unlike ETH on Base. */
  coin?: string;
  pattern: RegExp;
  placeholder: string;
  icon: string | null;
  /** Deposits here may come with a memo the transfer must include. */
  memo?: boolean;
  /** Confirms slowly (minutes to an hour): longer deposit window, more price protection. */
  slow?: boolean;
  /** 1Click refunds deposits from here only to an address on this chain, never into NEAR Intents. */
  refundsOnChain?: boolean;
  /** The EIP-155 chain id, where an EVM wallet can pay a deposit (`eth_sendTransaction`). */
  evmChainId?: number;
  /** Where it sorts in the picker. */
  order: number;
};

const EVM = /^0x[0-9a-fA-F]{40}$/;
const SVM = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const icon = (slug: string) => `https://icons.llamao.fi/icons/chains/rsz_${slug}.jpg`;

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const EVM_PLACEHOLDER = "0x0000000000000000000000000000000000000001";
const SOL_PLACEHOLDER = "So11111111111111111111111111111111111111112";
const evm = (name: string, slug: string, order: number, more: Pick<ChainInfo, "coin" | "evmChainId" | "refundsOnChain"> = {}): ChainInfo => ({
  name,
  pattern: EVM,
  placeholder: EVM_PLACEHOLDER,
  icon: icon(slug),
  order,
  ...more,
});

/**
 * Placeholders and patterns were checked against 1Click's dry quotes (Nov 30 2026); EVM chain ids against each chain's
 * docs, ethereum-lists and its RPC (Hyperliquid has none: 1Click deposits there are HyperCore transfers, not EVM ones). Its checks are stricter than these
 * patterns (EIP-55 checksums, for one), so the patterns only catch the obvious. Left out: Abstract (1Click takes no
 * address there), Pearl, Movement and Miden (no liquidity on any route).
 */
export const CHAINS: Record<string, ChainInfo> = {
  btc: {
    name: "Bitcoin",
    coin: "BTC",
    pattern: /^(?:[13][1-9A-HJ-NP-Za-km-z]{25,34}|bc1q[02-9ac-hj-np-z]{38}(?:[02-9ac-hj-np-z]{20})?|bc1p[02-9ac-hj-np-z]{58})$/,
    placeholder: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
    icon: icon("bitcoin"),
    slow: true,
    order: 0,
  },
  eth: evm("Ethereum", "ethereum", 1, { coin: "ETH", evmChainId: 1 }),
  sol: { name: "Solana", coin: "SOL", pattern: SVM, placeholder: SOL_PLACEHOLDER, icon: icon("solana"), order: 2 },
  base: evm("Base", "base", 3, { evmChainId: 8453 }),
  arb: evm("Arbitrum", "arbitrum", 4, { evmChainId: 42161 }),
  op: evm("Optimism", "optimism", 5, { evmChainId: 10 }),
  bsc: evm("BNB Chain", "binance", 6, { coin: "BNB", evmChainId: 56 }),
  pol: evm("Polygon", "polygon", 7, { coin: "POL", evmChainId: 137 }),
  avax: evm("Avalanche", "avalanche", 8, { coin: "AVAX", evmChainId: 43114 }),
  near: {
    name: "NEAR",
    coin: "NEAR",
    pattern: /^(?:[0-9a-f]{64}|0x[0-9a-f]{40}|(?=.{2,64}$)(?:[a-z\d]+[-_])*[a-z\d]+(?:\.(?:[a-z\d]+[-_])*[a-z\d]+)*)$/,
    placeholder: "near",
    icon: icon("near"),
    order: 9,
  },
  tron: { name: "Tron", coin: "TRX", pattern: /^T[1-9A-HJ-NP-Za-km-z]{33}$/, placeholder: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb", icon: icon("tron"), order: 10 },
  ton: {
    name: "TON",
    coin: "TON",
    pattern: /^(?:[EU]Q[\w+/-]{46}|-?[01]:[0-9a-fA-F]{64})$/,
    placeholder: "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c",
    icon: icon("ton"),
    order: 11,
  },
  sui: {
    name: "Sui",
    coin: "SUI",
    pattern: HEX32,
    placeholder: "0x0000000000000000000000000000000000000000000000000000000000000002",
    icon: icon("sui"),
    order: 12,
  },
  xrp: {
    name: "XRP Ledger",
    coin: "XRP",
    pattern: /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/,
    placeholder: "rrrrrrrrrrrrrrrrrrrrrhoLvTp",
    icon: icon("ripple"),
    order: 13,
  },
  doge: {
    name: "Dogecoin",
    coin: "DOGE",
    pattern: /^[DA9][1-9A-HJ-NP-Za-km-z]{33}$/,
    placeholder: "DDogepartyxxxxxxxxxxxxxxxxxxw1dfzr",
    icon: icon("doge"),
    slow: true,
    order: 14,
  },
  ltc: {
    name: "Litecoin",
    coin: "LTC",
    pattern: /^(?:[LM3][1-9A-HJ-NP-Za-km-z]{26,33}|ltc1q[02-9ac-hj-np-z]{38}(?:[02-9ac-hj-np-z]{20})?|ltc1p[02-9ac-hj-np-z]{58})$/,
    placeholder: "LKDxGDJq5fF4FohAB8zJH24mDDNHDNtqsE",
    icon: icon("litecoin"),
    slow: true,
    order: 15,
  },
  zec: {
    name: "Zcash",
    coin: "ZEC",
    pattern: /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/,
    placeholder: "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs",
    icon: icon("zcash"),
    slow: true,
    order: 16,
  },
  bch: {
    name: "Bitcoin Cash",
    coin: "BCH",
    pattern: /^(?:(?:bitcoincash:)?[qp][02-9ac-hj-np-z]{41}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/,
    placeholder: "bitcoincash:qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqfnhks603",
    icon: icon("bitcoincash"),
    slow: true,
    order: 17,
  },
  dash: {
    name: "Dash",
    coin: "DASH",
    pattern: /^[X7][1-9A-HJ-NP-Za-km-z]{33}$/,
    placeholder: "XagqqFetxiDb9wbartKDrXgnqLah6SqX2S",
    icon: "https://coin-images.coingecko.com/coins/images/19/large/dash-logo.png?1696501423",
    slow: true,
    order: 18,
  },
  cardano: {
    name: "Cardano",
    coin: "ADA",
    pattern: /^addr1[02-9ac-hj-np-z]{53,98}$/,
    placeholder: "addr1vyqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqkdl5mw",
    icon: icon("cardano"),
    order: 19,
  },
  stellar: {
    name: "Stellar",
    coin: "XLM",
    pattern: /^G[A-Z2-7]{55}$/,
    placeholder: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    icon: icon("stellar"),
    memo: true,
    order: 20,
  },
  aptos: {
    name: "Aptos",
    coin: "APT",
    pattern: HEX32,
    placeholder: "0x0000000000000000000000000000000000000000000000000000000000000001",
    icon: icon("aptos"),
    order: 21,
  },
  starknet: {
    name: "Starknet",
    coin: "STRK",
    pattern: /^0x[0-9a-fA-F]{1,64}$/,
    placeholder: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
    icon: "https://coin-images.coingecko.com/coins/images/26433/large/starknet.png?1696525507",
    order: 22,
  },
  gnosis: evm("Gnosis", "gnosis", 23, { evmChainId: 100 }),
  bera: evm("Berachain", "berachain", 24, { coin: "BERA", evmChainId: 80094 }),
  monad: evm("Monad", "monad", 25, { coin: "MON", evmChainId: 143 }),
  scroll: evm("Scroll", "scroll", 26, { evmChainId: 534352 }),
  plasma: evm("Plasma", "plasma", 27, { coin: "XPL", evmChainId: 9745 }),
  xlayer: evm("X Layer", "x%20layer", 28, { coin: "OKB", evmChainId: 196 }),
  hood: evm("Robinhood Chain", "robinhood", 29, { evmChainId: 4663 }),
  hypercore: evm("Hyperliquid", "hyperliquid", 30, { refundsOnChain: true }),
  adi: evm("ADI Chain", "adi", 31, { evmChainId: 36900 }),
  fogo: { name: "Fogo", pattern: SVM, placeholder: SOL_PLACEHOLDER, icon: icon("fogo"), order: 32 },
  aleo: {
    name: "Aleo",
    coin: "ALEO",
    pattern: /^aleo1[02-9ac-hj-np-z]{58}$/,
    placeholder: "aleo1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq3ljyzc",
    icon: icon("aleo"),
    order: 33,
  },
  qtc: {
    name: "Quantus",
    coin: "QTC",
    pattern: /^qz[1-9A-HJ-NP-Za-km-z]{47}$/,
    placeholder: "qzjTEdq3Wd1d98kaeE1RTDPBBYBfY6XpfCtaLq97wmfcACqCd",
    icon: "https://explorer.near-intents.org/icons/network/quantus.svg",
    order: 34,
  },
};

export function chainOf(id: string): Chain | null {
  const info = CHAINS[id];
  return info ? { id, name: info.name, icon: info.icon } : null;
}

/** Whether addresses on a chain are EVM ones: one key, the same address on every EVM chain. */
export const isEvmChain = (chainId: string) => CHAINS[chainId]?.pattern === EVM;

/** A first check of an address on a chain. The provider has the last word. */
export const isAddress = (chainId: string, text: string) => !!CHAINS[chainId]?.pattern.test(text.trim());

/**
 * Whether one key controls the same address on both chains: EVM to EVM, or Solana-style to Solana-style. Only then can
 * an address on one stand in for the user's address on the other (a Hyperliquid refund to the receive address, say).
 */
export function sameKeyFamily(a: string, b: string): boolean {
  const pattern = CHAINS[a]?.pattern;
  return !!pattern && pattern === CHAINS[b]?.pattern && (pattern === EVM || pattern === SVM);
}

export const placeholderFor = (chainId: string) => CHAINS[chainId]?.placeholder ?? null;

/** An order on the NEAR Intents explorer, by its deposit address (and memo, where the chain uses one). */
export const explorerUrlOf = (depositAddress: string, memo: string | null) =>
  `https://explorer.near-intents.org/transactions/${encodeURIComponent(depositAddress)}${memo ? `?depositMemo=${encodeURIComponent(memo)}` : ""}`;
