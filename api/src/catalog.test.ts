import { describe, expect, test } from "bun:test";
import { curate, toToken } from "./catalog";
import type { OneClickToken } from "./oneclick";

const raw = (assetId: string, blockchain: string, symbol: string, extra: Partial<OneClickToken> = {}): OneClickToken => ({
  assetId,
  blockchain,
  symbol,
  decimals: 18,
  price: 1,
  ...extra,
});

describe("toToken", () => {
  test("maps 1Click's token, cleaning the symbol and taking art by CoinGecko id", () => {
    const art = new Map([["bitcoin", { name: "Bitcoin", image: "https://img.test/btc.png" }]]);
    const token = toToken(raw("nep141:btc.omft.near", "btc", "BTC(OMNI)", { decimals: 8, price: 90_000, coingeckoId: "bitcoin" }), art);
    expect(token).toMatchObject({ symbol: "BTC", name: "Bitcoin", decimals: 8, contract: null, priceUsd: 90_000, icon: "https://img.test/btc.png" });
    expect(token?.chain.id).toBe("btc");
  });

  test("has no price unless 1Click gives a positive one, and skips chains we don't offer", () => {
    expect(toToken(raw("a", "eth", "X", { price: 0 }), new Map())?.priceUsd).toBeNull();
    expect(toToken(raw("a", "eth", "X", { price: null }), new Map())).toMatchObject({ priceUsd: null, name: "X", icon: null });
    expect(toToken(raw("a", "unknownchain", "X"), new Map())).toBeNull();
  });
});

describe("curate", () => {
  test("keeps one token per chain + contract: not deprecated, then nep141", () => {
    const list = curate(
      [
        raw("1cs_v1:btc:native:coin", "btc", "BTC"),
        raw("nep141:btc.omft.near", "btc", "BTC"),
        raw("nep245:v2_1.omni.hot.tg:56_1", "bsc", "BNB"),
        raw("nep141:bnb.omdep.near", "bsc", "BNB(DEPRECATED)"),
        raw("nep141:usdc-eth.near", "eth", "USDC", { contractAddress: "0xA0b8" }),
        raw("nep245:usdc-eth", "eth", "USDC", { contractAddress: "0xa0b8" }),
        raw("nep141:xpl.near", "plasma", "XPL_(DEPRECATED)"),
        raw("nep141:foo.near", "unknownchain", "FOO"),
      ],
      new Map(),
    );
    expect(list.map((t) => t.assetId)).toEqual(["nep141:btc.omft.near", "nep141:usdc-eth.near", "nep245:v2_1.omni.hot.tg:56_1"]);
  });

  test("sorts featured tokens first, the rest by chain order", () => {
    const list = curate([raw("d", "tron", "TRX"), raw("c", "sol", "SOL"), raw("b", "near", "WNEAR"), raw("a", "btc", "BTC")], new Map());
    expect(list.map((t) => t.symbol)).toEqual(["BTC", "SOL", "WNEAR", "TRX"]);
  });
});
