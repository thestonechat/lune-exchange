/**
 * The tokens we offer: 1Click's list, on the chains we can validate addresses for, with names and logos from
 * CoinGecko. Prices move, so the list is fetched again after a minute; logos and names after six hours.
 */

import { CHAINS, chainOf } from "@lune-exchange/shared/chains";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { z } from "zod";
import { ApiFailure } from "./http";
import { type OneClickToken, oneClick } from "./oneclick";

const PRICES_TTL_MS = 60_000;
const ART_TTL_MS = 6 * 3_600_000;

/** The tokens most people come for, in this order; everything else follows by chain, then symbol. */
const FEATURED = [
  "BTC@btc",
  "ETH@eth",
  "SOL@sol",
  "USDC@sol",
  "USDC@eth",
  "USDC@base",
  "USDT@eth",
  "ETH@base",
  "ETH@arb",
  "USDC@arb",
  "USDT@sol",
  "NEAR@near",
  "BNB@bsc",
  "USDT@tron",
];

type Art = { name: string; image: string };
const artSchema = z.array(z.object({ id: z.string(), name: z.string(), image: z.url() }));
let art: { at: number; byId: Map<string, Art> } | null = null;

/** Names and logos by CoinGecko id, in one keyless call. An outage leaves tokens with their symbol and initial. */
async function artFor(ids: string[]): Promise<Map<string, Art>> {
  if (art && Date.now() - art.at < ART_TTL_MS) return art.byId;
  const url = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&per_page=250&ids=${ids.join(",")}`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000), headers: { accept: "application/json" } });
    const parsed = artSchema.safeParse(await response.json());
    if (!parsed.success) throw new Error(`CoinGecko answered ${response.status}`);
    art = { at: Date.now(), byId: new Map(parsed.data.map((coin) => [coin.id, { name: coin.name, image: coin.image }])) };
  } catch (error) {
    console.warn("Token logos unavailable", error instanceof Error ? error.message : error);
    art = { at: Date.now() - ART_TTL_MS + 60_000, byId: art?.byId ?? new Map() }; // try again in a minute
  }
  return art.byId;
}

/** "BTC(OMNI)" → "BTC", "XPL_(DEPRECATED)" → "XPL". */
const cleanSymbol = (symbol: string) => symbol.replace(/_?\((OMNI|DEPRECATED)\)$/i, "");
const isDeprecated = (raw: OneClickToken) => /DEPRECATED/i.test(raw.symbol);

export function toToken(raw: OneClickToken, artById: Map<string, Art>): Token | null {
  const chain = chainOf(raw.blockchain);
  if (!chain) return null;
  const looks = raw.coingeckoId ? artById.get(raw.coingeckoId) : undefined;
  return {
    assetId: raw.assetId,
    symbol: cleanSymbol(raw.symbol),
    name: looks?.name ?? cleanSymbol(raw.symbol),
    decimals: raw.decimals,
    chain,
    contract: raw.contractAddress ?? null,
    priceUsd: typeof raw.price === "number" && Number.isFinite(raw.price) && raw.price > 0 ? raw.price : null,
    icon: looks?.image ?? null,
  };
}

const rank = (token: Token) => {
  const featured = FEATURED.indexOf(`${token.symbol}@${token.chain.id}`);
  return featured === -1 ? FEATURED.length + (CHAINS[token.chain.id]?.order ?? 99) : featured;
};

/**
 * One token per (chain, contract): 1Click lists some twice through different bridges; the current one wins
 * (not deprecated, then the `nep141` id its docs use).
 */
export function curate(raw: OneClickToken[], artById: Map<string, Art>): Token[] {
  const kept = new Map<string, OneClickToken>();
  const preference = (t: OneClickToken) => (isDeprecated(t) ? 2 : t.assetId.startsWith("nep141:") ? 0 : 1);
  for (const token of raw) {
    const key = `${token.blockchain}:${(token.contractAddress ?? "native").toLowerCase()}`;
    const held = kept.get(key);
    if (!held || preference(token) < preference(held)) kept.set(key, token);
  }
  return [...kept.values()]
    .filter((t) => !isDeprecated(t))
    .flatMap((t) => toToken(t, artById) ?? [])
    .sort((a, b) => rank(a) - rank(b) || a.chain.name.localeCompare(b.chain.name) || a.symbol.localeCompare(b.symbol));
}

type Catalog = { list: Token[]; byId: Map<string, Token> };
let catalog: { at: number; value: Promise<Catalog> } | null = null;

async function load(): Promise<Catalog> {
  const raw = await oneClick.tokens();
  const artById = await artFor([...new Set(raw.flatMap((t) => t.coingeckoId ?? []))].sort());
  // Status lookups resolve any token 1Click names, even one we no longer list.
  const byId = new Map(raw.flatMap((t) => toToken(t, artById) ?? []).map((t) => [t.assetId, t]));
  return { list: curate(raw, artById), byId };
}

/** The catalog, shared by concurrent requests; a failed load is not kept. */
export function getCatalog(): Promise<Catalog> {
  if (catalog && Date.now() - catalog.at < PRICES_TTL_MS) return catalog.value;
  const value = load();
  catalog = { at: Date.now(), value };
  value.catch(() => {
    if (catalog?.value === value) catalog = null;
  });
  return value;
}

/** Any token 1Click names (status lookups of older orders). */
export async function tokenById(assetId: string): Promise<Token> {
  const token = (await getCatalog()).byId.get(assetId);
  if (!token) throw new ApiFailure("invalid_request", "We don't offer this token.");
  return token;
}

/** A token we offer for a new swap. */
export async function offeredToken(assetId: string): Promise<Token> {
  const token = (await getCatalog()).list.find((t) => t.assetId === assetId);
  if (!token) throw new ApiFailure("invalid_request", "We don't offer this token.");
  return token;
}
