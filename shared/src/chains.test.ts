import { describe, expect, test } from "bun:test";
import { CHAINS, chainOf, explorerUrlOf, isAddress, isEvmChain, placeholderFor, sameKeyFamily } from "./chains";

const EVM_ADDRESS = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";
const BTC_ADDRESS = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";

describe("isAddress", () => {
  test.each(Object.entries(CHAINS))("%s accepts its own placeholder", (id, info) => {
    expect(isAddress(id, info.placeholder)).toBe(true);
    expect(placeholderFor(id)).toBe(info.placeholder);
  });

  test("rejects another chain's address", () => {
    for (const chain of ["sol", "tron", "btc"]) expect(isAddress(chain, EVM_ADDRESS)).toBe(false);
    expect(isAddress("doge", BTC_ADDRESS)).toBe(false);
    expect(isAddress("eth", CHAINS.sol?.placeholder ?? "")).toBe(false);
    expect(isAddress("eth", EVM_ADDRESS)).toBe(true);
  });

  test("rejects empty input and unknown chains, trims whitespace", () => {
    for (const chain of Object.keys(CHAINS)) {
      expect(isAddress(chain, "")).toBe(false);
      expect(isAddress(chain, "   ")).toBe(false);
    }
    expect(isAddress("eth", `  ${EVM_ADDRESS}\n`)).toBe(true);
    expect(isAddress("nope", EVM_ADDRESS)).toBe(false);
    expect(placeholderFor("nope")).toBeNull();
  });
});

test("chainOf", () => {
  expect(chainOf("sol")).toEqual({ id: "sol", name: "Solana", icon: CHAINS.sol?.icon ?? null });
  expect(chainOf("nope")).toBeNull();
});

test("explorerUrlOf", () => {
  expect(explorerUrlOf("abc", null)).toBe("https://explorer.near-intents.org/transactions/abc");
  expect(explorerUrlOf("GA5Z/X", "12 34")).toBe("https://explorer.near-intents.org/transactions/GA5Z%2FX?depositMemo=12%2034");
});

describe("sameKeyFamily", () => {
  test("EVM chains share keys, as do Solana-style ones", () => {
    expect(sameKeyFamily("eth", "base")).toBe(true);
    expect(sameKeyFamily("bsc", "arb")).toBe(true);
    expect(sameKeyFamily("sol", "sol")).toBe(true);
    expect(sameKeyFamily("sol", "fogo")).toBe(true);
  });
  test("different formats, look-alike formats and unknown chains don't", () => {
    expect(sameKeyFamily("btc", "sol")).toBe(false);
    expect(sameKeyFamily("eth", "tron")).toBe(false);
    expect(sameKeyFamily("sui", "aptos")).toBe(false);
    expect(sameKeyFamily("btc", "btc")).toBe(false);
    expect(sameKeyFamily("nope", "nope")).toBe(false);
  });
});

describe("EVM chains", () => {
  test("chain ids only on EVM chains, each its own; Hyperliquid (HyperCore) has none", () => {
    const ids = Object.entries(CHAINS).flatMap(([id, info]) => (info.evmChainId === undefined ? [] : [[id, info.evmChainId] as const]));
    for (const [id] of ids) expect(isEvmChain(id)).toBe(true);
    expect(new Set(ids.map(([, n]) => n)).size).toBe(ids.length);
    expect(CHAINS.base?.evmChainId).toBe(8453);
    expect(CHAINS.hypercore?.evmChainId).toBeUndefined();
    expect(isEvmChain("hypercore")).toBe(true);
    expect(isEvmChain("sol")).toBe(false);
    expect(isEvmChain("nope")).toBe(false);
  });
});
