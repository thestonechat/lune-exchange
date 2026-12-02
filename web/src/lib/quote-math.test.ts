import { describe, expect, test } from "bun:test";
import { BTC, quote, SOL, token, USDC } from "@lune-exchange/shared/fixtures";
import { costOf, formatRate, movedAgainst, quoteRate } from "./quote-math";

const USDT = token("USDT", "eth", 6, { priceUsd: 1 });

describe("quoteRate", () => {
  const solToUsdc = quote([SOL, "1000000000"], [USDC, "71450000"]);

  test("is per one of the token that isn't a dollar", () => {
    expect(quoteRate(solToUsdc)).toEqual({ base: SOL, counter: USDC, rate: 71.45 });
    const usdcToSol = quoteRate(quote([USDC, "100000000"], [SOL, "1400000000"]));
    expect(usdcToSol.base).toBe(SOL);
    expect(usdcToSol.counter).toBe(USDC);
    expect(usdcToSol.rate).toBeCloseTo(100 / 1.4, 9);
  });

  test("uses the sent token as base when both or neither are stable", () => {
    expect(quoteRate(quote([SOL, "1000000000"], [BTC, "155000"])).base).toBe(SOL);
    expect(quoteRate(quote([USDC, "1000000"], [USDT, "999000"]))).toEqual({ base: USDC, counter: USDT, rate: 0.999 });
  });

  test("inverted flips base and rate", () => {
    const { base, counter, rate } = quoteRate(solToUsdc, true);
    expect([base, counter]).toEqual([USDC, SOL]);
    expect(rate).toBeCloseTo(1 / 71.45, 12);
  });

  test("is 0, not Infinity, for an empty side", () => {
    expect(quoteRate(quote([SOL, "0"], [USDC, "0"])).rate).toBe(0);
    expect(quoteRate(quote([SOL, "1000000000"], [USDC, "0"]), true).rate).toBe(0);
  });
});

describe("costOf", () => {
  test("splits the all-in cost into ours, delivery and the rest", () => {
    const q = quote([USDC, "1000000000"], [USDT, "990000000"], {
      sendUsd: 1000,
      receiveUsd: 990,
      feeBps: 5,
      deliveryFee: { token: USDT, amount: "500000" },
    });
    expect(costOf(q)).toEqual({ usd: 10, pct: 1, oursUsd: 0.5, deliveryUsd: 0.5, otherUsd: 9 });
  });

  test("is null when the provider can't price a side", () => {
    const base = quote([SOL, "1"], [USDC, "1"]);
    expect(costOf({ ...base, sendUsd: null, receiveUsd: 1 })).toBeNull();
    expect(costOf({ ...base, sendUsd: 1, receiveUsd: null })).toBeNull();
    expect(costOf({ ...base, sendUsd: 0, receiveUsd: 0 })).toBeNull();
  });

  test("clamps a receive priced above the send to no cost", () => {
    const cost = costOf(quote([SOL, "1"], [USDC, "1"], { sendUsd: 100, receiveUsd: 100.2, feeBps: 5 }));
    expect(cost).toMatchObject({ usd: 0, pct: 0, otherUsd: 0 });
    expect(cost?.oursUsd).toBeCloseTo(0.05, 12);
  });

  test("delivery is 0 without a destination price", () => {
    const noPrice = token("WIF", "sol", 6);
    const q = quote([SOL, "1"], [noPrice, "1"], { sendUsd: 100, receiveUsd: 99, deliveryFee: { token: noPrice, amount: "1000000" } });
    expect(costOf(q)?.deliveryUsd).toBe(0);
  });
});

test("movedAgainst triggers only past 0.5% less", () => {
  const seen = quote([SOL, "1"], [USDC, "1000000"]);
  const next = (amount: string) => quote([SOL, "1"], [USDC, amount]);
  expect(movedAgainst(seen, next("995000"))).toBe(false);
  expect(movedAgainst(seen, next("994999"))).toBe(true);
  expect(movedAgainst(seen, next("1100000"))).toBe(false);
  expect(movedAgainst(quote([SOL, "1"], [USDC, "0"]), next("1"))).toBe(false);
});

test("formatRate never uses exponent notation", () => {
  const format = (n: number) => n.toFixed(2);
  expect(formatRate(0.0000053612, "BTC", format)).toBe("0.00000536");
  expect(formatRate(71.456, "USDC", format)).toBe("71.46");
  expect(formatRate(0, "USDC", format)).toBe("0.00");
});
