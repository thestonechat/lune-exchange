import { describe, expect, test } from "bun:test";
import { CHAINS } from "./chains";
import {
  CHAIN_SLUGS,
  canonicalSwapPath,
  chainOfSlug,
  DEFAULT_CHAINS,
  findToken,
  pairOfPath,
  pairSlug,
  parsePairSlug,
  resolvePair,
  sideOf,
  symbolSlug,
} from "./swap-slugs";

describe("chain slugs", () => {
  test("every chain has one, and they're unique, lowercase words", () => {
    expect(Object.keys(CHAIN_SLUGS).sort()).toEqual(Object.keys(CHAINS).sort());
    const slugs = Object.values(CHAIN_SLUGS);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+$/);
  });

  test("a slug always means its own chain, whatever else aliases it", () => {
    for (const [id, slug] of Object.entries(CHAIN_SLUGS)) expect(chainOfSlug(slug)).toBe(id);
  });

  test("names, ids and coins are aliases", () => {
    expect(chainOfSlug("ethereum")).toBe("eth");
    expect(chainOfSlug("solana")).toBe("sol");
    expect(chainOfSlug("pol")).toBe("pol");
    expect(chainOfSlug("matic")).toBe("pol");
    expect(chainOfSlug("trx")).toBe("tron");
    expect(chainOfSlug("trc20")).toBe("tron");
    expect(chainOfSlug("bnbchain")).toBe("bsc");
    expect(chainOfSlug("nope")).toBeNull();
  });

  test("defaults point at real chains", () => {
    for (const chain of Object.values(DEFAULT_CHAINS)) expect(CHAINS[chain]).toBeDefined();
  });
});

describe("parsePairSlug", () => {
  test("a chain's coin, bare, is on its own chain", () => {
    expect(parsePairSlug("eth-to-sol")).toEqual({ from: { symbol: "eth", chain: "eth" }, to: { symbol: "sol", chain: "sol" } });
    expect(parsePairSlug("trx-to-btc")?.from).toEqual({ symbol: "trx", chain: "tron" });
  });

  test("explicit chains, by slug or alias", () => {
    expect(parsePairSlug("usdc-sol-to-usdc-eth")).toEqual({ from: { symbol: "usdc", chain: "sol" }, to: { symbol: "usdc", chain: "eth" } });
    expect(parsePairSlug("usdt-trc20-to-usdc-polygon")?.to).toEqual({ symbol: "usdc", chain: "pol" });
  });

  test("bare symbols: default chain, a chain's name for its coin, or unplaced", () => {
    expect(parsePairSlug("usdc-to-sol")?.from).toEqual({ symbol: "usdc", chain: "eth" });
    expect(parsePairSlug("ethereum-to-solana")).toEqual({ from: { symbol: "eth", chain: "eth" }, to: { symbol: "sol", chain: "sol" } });
    expect(parsePairSlug("trump-to-sol")?.from).toEqual({ symbol: "trump", chain: null });
    expect(parsePairSlug("op-to-eth")?.from).toEqual({ symbol: "op", chain: null });
  });

  test.each([
    "",
    "eth",
    "eth-sol",
    "eth-to-",
    "-to-sol",
    "eth-to-sol-to-btc",
    "eth-nope-to-sol",
    "usdc-sol-eth-to-btc",
    "eth-to-eth",
    "eth-eth-to-ethereum",
    "e_th-to-sol",
  ])("%p is not a pair", (slug) => expect(parsePairSlug(slug)).toBeNull());
});

describe("canonical paths", () => {
  test.each([
    ["/swap/eth-to-sol", "/swap/eth-to-sol"],
    ["/swap/ETH-to-SOL", "/swap/eth-to-sol"],
    ["/swap/eth-to-sol/", "/swap/eth-to-sol"],
    ["/swap/eth-ethereum-to-sol-solana", "/swap/eth-to-sol"],
    ["/swap/eth-eth-to-sol", "/swap/eth-to-sol"],
    ["/swap/usdc-to-sol", "/swap/usdc-eth-to-sol"],
    ["/swap/USDC-Solana-to-USDC-Ethereum", "/swap/usdc-sol-to-usdc-eth"],
    ["/swap/usdt-trc20-to-usdc-base", "/swap/usdt-tron-to-usdc-base"],
    ["/swap/eth-base-to-eth", "/swap/eth-base-to-eth"],
    ["/swap/usdc-matic-to-usdc-base", "/swap/usdc-polygon-to-usdc-base"],
    ["/swap/bitcoin-to-usdc-sol", "/swap/btc-to-usdc-sol"],
    ["/swap/trump-to-sol", "/swap/trump-to-sol"],
    ["/swap/trump-sol-to-sol", "/swap/trump-sol-to-sol"],
    ["/swap/eth%2Dto%2Dsol", "/swap/eth-to-sol"],
  ])("%s → %s", (path, canonical) => expect(canonicalSwapPath(path)).toBe(canonical));

  test("not pairs: null; not swap pages: undefined", () => {
    expect(canonicalSwapPath("/swap/hello")).toBeNull();
    expect(canonicalSwapPath("/swap/%E0%A4%A")).toBeNull();
    expect(pairOfPath("/swap")).toBeNull();
    expect(pairOfPath("/swap/a/b")).toBeUndefined();
    expect(pairOfPath("/")).toBeUndefined();
    expect(pairOfPath("/terms")).toBeUndefined();
  });

  test("canonical slugs are fixed points", () => {
    for (const slug of ["eth-to-sol", "usdc-sol-to-usdc-eth", "btc-to-usdc-sol", "usdt-tron-to-usdc-base", "eth-arb-to-eth-base"]) {
      const pair = parsePairSlug(slug);
      expect(pair && pairSlug(pair)).toBe(slug);
    }
  });
});

describe("tokens", () => {
  const chain = (id: string) => ({ id, name: CHAINS[id]?.name ?? id, icon: null });
  const tokens = [
    { assetId: "a", symbol: "USDC", chain: chain("sol") },
    { assetId: "b", symbol: "USDC", chain: chain("eth") },
    { assetId: "c", symbol: "$WIF", chain: chain("sol") },
    { assetId: "d", symbol: "ETH", chain: chain("eth") },
  ];

  test("symbol slugs keep letters and digits", () => {
    expect(symbolSlug("$WIF")).toBe("wif");
    expect(symbolSlug("kV-gtSOLb")).toBe("kvgtsolb");
    expect(symbolSlug("USDT0")).toBe("usdt0");
  });

  test("findToken: by chain, or the first listed for a bare symbol", () => {
    expect(findToken(tokens, { symbol: "usdc", chain: "eth" })?.assetId).toBe("b");
    expect(findToken(tokens, { symbol: "usdc", chain: null })?.assetId).toBe("a");
    expect(findToken(tokens, { symbol: "wif", chain: null })?.assetId).toBe("c");
    expect(findToken(tokens, { symbol: "usdc", chain: "base" })).toBeUndefined();
  });

  test("resolvePair", () => {
    const pair = resolvePair(tokens, { from: { symbol: "eth", chain: "eth" }, to: { symbol: "usdc", chain: "sol" } });
    expect([pair?.from.assetId, pair?.to.assetId]).toEqual(["d", "a"]);
    expect(resolvePair(tokens, { from: { symbol: "eth", chain: "eth" }, to: { symbol: "sol", chain: "sol" } })).toBeNull();
  });

  test("a placed token's side is canonical", () => {
    const wif = tokens[2];
    expect(wif && pairSlug({ from: sideOf(wif), to: { symbol: "sol", chain: "sol" } })).toBe("wif-sol-to-sol");
  });
});
