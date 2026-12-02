/**
 * Swap page URLs: `/swap/{from}-to-{to}`, each side a token symbol (`eth`) or a symbol and its chain (`usdc-sol`).
 * Lowercase, letters and digits only (a symbol loses anything else: `$WIF` is `wif`).
 *
 * The canonical form, which every other spelling redirects to (301):
 * - A chain's own coin on that chain is its bare symbol: `eth` is ETH on Ethereum, `sol`, `btc`, `trx`, `bnb`.
 * - Every other token names its chain, always (`usdc-sol`, `eth-base`, `trump-sol`), so a link never changes meaning
 *   when a token is listed on one more chain.
 * - A bare symbol that isn't a chain's coin goes to its default chain (`DEFAULT_CHAINS`: USDC and USDT → Ethereum);
 *   one without a default stays bare until the browser finds its chain in the live token list.
 * - Chains by their slug (`CHAIN_SLUGS`); other names for one (`ethereum`, `solana`, `matic`, `trc20`) are aliases.
 *
 * Pure and data-free (no token list), so the edge can canonicalise before anything is served.
 */
import { CHAINS } from "./chains";
import type { Token } from "./contracts/tokens";

/** Each chain's URL slug, by chain id: short and stable. Links and search results keep them, so never rename one. */
export const CHAIN_SLUGS: Record<string, string> = {
  btc: "btc",
  eth: "eth",
  sol: "sol",
  base: "base",
  arb: "arb",
  op: "op",
  bsc: "bsc",
  pol: "polygon",
  avax: "avax",
  near: "near",
  tron: "tron",
  ton: "ton",
  sui: "sui",
  xrp: "xrp",
  doge: "doge",
  ltc: "ltc",
  zec: "zec",
  bch: "bch",
  dash: "dash",
  cardano: "cardano",
  stellar: "stellar",
  aptos: "aptos",
  starknet: "starknet",
  gnosis: "gnosis",
  bera: "bera",
  monad: "monad",
  scroll: "scroll",
  plasma: "plasma",
  xlayer: "xlayer",
  hood: "robinhood",
  hypercore: "hyperliquid",
  adi: "adi",
  fogo: "fogo",
  aleo: "aleo",
  qtc: "quantus",
};

/**
 * Where a bare symbol that isn't a chain's own coin goes: the chain its biggest market is on. Documented in the
 * README; changing one changes where old links land, so add rather than edit.
 */
export const DEFAULT_CHAINS: Record<string, string> = {
  usdc: "eth",
  usdt: "eth",
  usdt0: "arb",
  dai: "eth",
  weth: "eth",
  wbtc: "eth",
};

/** Other names people type for a chain, beyond its slug, id, name and coin. */
const MORE_ALIASES: Record<string, string> = {
  ethereum: "eth",
  erc20: "eth",
  arbitrumone: "arb",
  binance: "bsc",
  bep20: "bsc",
  matic: "pol",
  trc20: "tron",
  spl: "sol",
  xdai: "gnosis",
};

/** A symbol as URLs spell it: lowercase letters and digits. */
export const symbolSlug = (symbol: string) => symbol.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A chain's own coin → that chain: `eth` → Ethereum, `trx` → Tron. */
const HOME: Record<string, string> = Object.fromEntries(Object.entries(CHAINS).flatMap(([id, chain]) => (chain.coin ? [[symbolSlug(chain.coin), id]] : [])));

/** Every spelling of a chain → its id. The canonical slugs win any clash, then ids, then names, then coins. */
const ALIASES: Record<string, string> = Object.fromEntries([
  ...Object.entries(HOME).map(([coin, id]) => [coin, id]),
  ...Object.entries(MORE_ALIASES),
  ...Object.entries(CHAINS).map(([id, chain]) => [symbolSlug(chain.name), id]),
  ...Object.keys(CHAINS).map((id) => [id, id]),
  ...Object.entries(CHAIN_SLUGS).map(([id, slug]) => [slug, id]),
]);

/** The chain a slug (or another name for it) means, by id. */
export const chainOfSlug = (text: string): string | null => ALIASES[text] ?? null;

/** The chain whose own coin this symbol is (a symbol slug), if any. */
export const homeChainOf = (symbol: string): string | null => HOME[symbol] ?? null;

/** One side of a pair: a symbol slug and its chain id; `chain` null: a bare symbol only the token list can place. */
export type PairSide = { symbol: string; chain: string | null };
export type PairSlug = { from: PairSide; to: PairSide };

const WORD = /^[a-z0-9]+$/;

function parseSide(text: string): PairSide | null {
  const [symbol, chainText, ...rest] = text.split("-");
  if (!symbol || !WORD.test(symbol) || rest.length) return null;
  if (chainText !== undefined) {
    const chain = chainOfSlug(chainText);
    return chain ? { symbol, chain } : null;
  }
  const home = homeChainOf(symbol);
  if (home) return { symbol, chain: home };
  // A chain's name for its coin: `ethereum` is ETH, `solana` is SOL.
  const named = chainOfSlug(symbol);
  const coin = named ? CHAINS[named]?.coin : undefined;
  if (named && coin) return { symbol: symbolSlug(coin), chain: named };
  return { symbol, chain: DEFAULT_CHAINS[symbol] ?? null };
}

/** A lowercase slug (`usdc-sol-to-eth`) as a pair, in any accepted spelling; null when it can't be one. */
export function parsePairSlug(slug: string): PairSlug | null {
  const sides = slug.split("-to-");
  if (sides.length !== 2) return null;
  const from = parseSide(sides[0] ?? "");
  const to = parseSide(sides[1] ?? "");
  if (!from || !to || (from.symbol === to.symbol && from.chain === to.chain)) return null;
  return { from, to };
}

/** A side as canonical URLs spell it. */
export const sideSlug = ({ symbol, chain }: PairSide) =>
  chain === null || homeChainOf(symbol) === chain ? symbol : `${symbol}-${CHAIN_SLUGS[chain] ?? chain}`;

/** A pair's canonical slug. */
export const pairSlug = ({ from, to }: PairSlug) => `${sideSlug(from)}-to-${sideSlug(to)}`;

/** The path for a swap of one token to another. */
export const swapPath = (pair: PairSlug) => `/swap/${pairSlug(pair)}`;

/** A token as a pair side. */
export const sideOf = (token: Pick<Token, "symbol" | "chain">): PairSide => ({ symbol: symbolSlug(token.symbol), chain: token.chain.id });

const SWAP_PATH = /^\/swap\/([^/]+)\/?$/;

/**
 * The pair a `/swap/…` path names (any accepted spelling, any case): null when it names none. `undefined` when the
 * path isn't a swap page at all.
 */
export function pairOfPath(pathname: string): PairSlug | null | undefined {
  const match = SWAP_PATH.exec(pathname);
  if (!match?.[1]) return pathname === "/swap" || pathname === "/swap/" ? null : undefined;
  try {
    return parsePairSlug(decodeURIComponent(match[1]).toLowerCase());
  } catch {
    return null;
  }
}

/** Where a `/swap/…` path should live: its canonical path, or null when it names no pair (or isn't a swap page). */
export function canonicalSwapPath(pathname: string): string | null {
  const pair = pairOfPath(pathname);
  return pair ? swapPath(pair) : null;
}

/**
 * The listed token a side means: by symbol and chain; a bare symbol takes the first match (the list is ranked, so the
 * main one).
 */
export const findToken = <T extends Pick<Token, "symbol" | "chain">>(tokens: readonly T[], side: PairSide): T | undefined =>
  tokens.find((token) => symbolSlug(token.symbol) === side.symbol && (side.chain === null || token.chain.id === side.chain));

/** Both tokens of a pair from the list, or null when either isn't listed (or both are one token). */
export function resolvePair<T extends Pick<Token, "symbol" | "chain" | "assetId">>(tokens: readonly T[], pair: PairSlug): { from: T; to: T } | null {
  const from = findToken(tokens, pair.from);
  const to = findToken(tokens, pair.to);
  return from && to && from.assetId !== to.assetId ? { from, to } : null;
}
