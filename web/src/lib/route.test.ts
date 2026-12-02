import { expect, test } from "bun:test";
import { walletProviderSchema } from "@lune-exchange/shared/contracts/quote";
import { walletSwapIdOf as sharedIdOf } from "@lune-exchange/shared/contracts/wallet";
import { parseRoute, parseWalletSwapId, walletSwapHref, walletSwapIdOf } from "./route";

test("the URL names the swap form, an order or a wallet swap", () => {
  expect(parseRoute("")).toEqual({ kind: "swap" });
  expect(parseRoute("?order=dep1")).toEqual({ kind: "order", id: "dep1", memo: null });
  expect(parseRoute("?order=dep1&memo=42")).toEqual({ kind: "order", id: "dep1", memo: "42" });
  expect(parseRoute("?order=relay%3Aabc")).toEqual({ kind: "order", id: "relay:abc", memo: null });
  expect(parseRoute("?tx=sig&until=123")).toEqual({ kind: "wallet-swap", id: "sig", until: 123 });
  expect(parseRoute("?tx=sig&until=soon")).toEqual({ kind: "wallet-swap", id: "sig", until: 0 });
  expect(parseRoute("?tx=mayan%3Asol%3Aabc")).toEqual({ kind: "wallet-swap", id: "mayan:sol:abc", until: 0 });
  expect(parseRoute("?order=")).toEqual({ kind: "swap" });
});

test("wallet swap ids are the API's: provider, chain and reference", () => {
  for (const provider of walletProviderSchema.options) {
    expect(walletSwapIdOf(provider, "base", "0xabc")).toBe(sharedIdOf(provider, "base", "0xabc"));
    expect(parseWalletSwapId(walletSwapIdOf(provider, "base", "0xabc"))).toEqual({ provider, chain: "base", ref: "0xabc" });
  }
});

test("anything else is not a wallet swap id: a Jupiter signature is followed by the older route", () => {
  for (const id of [
    "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW",
    "kyber:eth",
    "near-intents:eth:0xabc",
    "kyber:eth:0xabc:extra",
    "kyber::0xabc",
  ])
    expect(parseWalletSwapId(id)).toBeNull();
});

test("a wallet swap's link carries the last block only for a Jupiter signature", () => {
  expect(walletSwapHref("sig", 99)).toBe("/?tx=sig&until=99");
  expect(walletSwapHref("relay:eth:0x1", null)).toBe("/?tx=relay%3Aeth%3A0x1");
});
