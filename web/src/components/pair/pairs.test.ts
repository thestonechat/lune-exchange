import { describe, expect, test } from "bun:test";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { pairSlug, parsePairSlug, resolvePair, sideSlug } from "@lune-exchange/shared/swap-slugs";
import { ASSETS } from "./assets";
import { POPULAR, pairCopy, tierOf } from "./copy";
import { CURATED } from "./pairs";
import recorded from "./tokens.fixture.json";

/** `GET /tokens`, recorded Dec 2 2026. */
const TOKENS = recorded as Token[];
/** Words the consumer UI never uses: provider names, "routes", unproven comparisons; and no em dashes or exclamations. */
const FORBIDDEN = /NEAR Intents|\bRelay\b|Jupiter|Kyber|Mayan|\broutes?\b|\b(cheapest|best rate|lowest)\b|—|!/i;

const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(strings)
      : value && typeof value === "object"
        ? Object.values(value).flatMap(strings)
        : [];

describe("curated pairs", () => {
  test("slugs are canonical, unique, and name both chains", () => {
    expect(new Set(CURATED.map((p) => p.slug)).size).toBe(CURATED.length);
    for (const { slug } of CURATED) {
      const pair = parsePairSlug(slug);
      expect(pair && pairSlug(pair)).toBe(slug);
      expect(pair?.from.chain && pair.to.chain).toBeTruthy();
    }
  });

  test("40 to 80 of them, and a landing list's worth popular", () => {
    expect(CURATED.length).toBeGreaterThanOrEqual(40);
    expect(CURATED.length).toBeLessThanOrEqual(80);
    expect(POPULAR.length).toBeGreaterThanOrEqual(12);
  });

  test.each(CURATED.map((p) => p.slug))("%s resolves to two listed tokens", (slug) => {
    const pair = parsePairSlug(slug);
    expect(pair && resolvePair(TOKENS, pair)).not.toBeNull();
  });

  test("every side has its facts, for its own chain", () => {
    for (const { slug } of CURATED) {
      const pair = parsePairSlug(slug);
      for (const side of pair ? [pair.from, pair.to] : []) {
        const asset = ASSETS[sideSlug(side)];
        expect(asset, `${slug}: ${sideSlug(side)}`).toBeDefined();
        expect(asset?.chain).toBe(side.chain ?? "");
        expect(asset?.symbol.toLowerCase()).toBe(side.symbol);
      }
    }
  });
});

describe("copy", () => {
  const copies = CURATED.map(pairCopy);

  test("titles, descriptions and subs are unique; descriptions fit a search result", () => {
    for (const key of ["title", "description", "sub"] as const) expect(new Set(copies.map((c) => c[key])).size).toBe(copies.length);
    for (const { description, title } of copies) {
      expect(description.length).toBeLessThanOrEqual(160);
      expect(title.length).toBeLessThanOrEqual(65);
    }
  });

  test("no provider names, routes, comparisons, em dashes or exclamations", () => {
    for (const copy of copies) for (const text of strings(copy)) expect(text, copy.slug).not.toMatch(FORBIDDEN);
  });

  test("related links stay on curated pages and skip the page itself", () => {
    const paths = new Set(copies.map((c) => c.path));
    for (const copy of copies) {
      expect(copy.related.length).toBeGreaterThanOrEqual(4);
      for (const link of copy.related) {
        expect(paths.has(link.href)).toBe(true);
        expect(link.href).not.toBe(copy.path);
      }
    }
  });

  test("the reverse pair comes first when it has a page", () => {
    const copy = copies.find((c) => c.slug === "eth-to-sol");
    expect(copy?.related[0]?.href).toBe("/swap/sol-to-eth");
  });

  test("h1 names chains only where they matter", () => {
    const h1 = (slug: string) => copies.find((c) => c.slug === slug)?.h1.join(" ");
    expect(h1("eth-to-sol")).toBe("Swap ETH to SOL");
    expect(h1("btc-to-usdc-sol")).toBe("Swap BTC to USDC on Solana");
    expect(h1("usdc-sol-to-usdc-eth")).toBe("Swap USDC on Solana to USDC on Ethereum");
    expect(h1("eth-to-eth-base")).toBe("Swap ETH on Ethereum to ETH on Base");
  });

  test("speed tiers", () => {
    expect(tierOf("sol", "sol")).toBe("seconds");
    expect(tierOf("base", "base")).toBe("seconds");
    expect(tierOf("eth", "sol")).toBe("minute");
    expect(tierOf("tron", "tron")).toBe("minute");
    expect(tierOf("btc", "sol")).toBe("bitcoin");
    expect(tierOf("doge", "btc")).toBe("bitcoin");
    expect(tierOf("doge", "sol")).toBe("slow");
  });
});

// One-off check against the live list: LIVE_API=http://localhost:3201 bun test src/components/pair
test.skipIf(!process.env.LIVE_API)("every curated pair resolves in the live token list", async () => {
  const live = (await (await fetch(`${process.env.LIVE_API}/tokens`)).json()) as Token[];
  const missing = CURATED.filter(({ slug }) => {
    const pair = parsePairSlug(slug);
    return !pair || !resolvePair(live, pair);
  }).map((p) => p.slug);
  expect(missing).toEqual([]);
});
