import { describe, expect, test } from "bun:test";
import { formatQuantity, formatUnits, isStable, parseUnits, toNumber, underCent } from "./units";

describe("formatUnits / parseUnits", () => {
  test("base units ↔ exact decimal strings", () => {
    expect(formatUnits(20500000n, 6)).toBe("20.5");
    expect(formatUnits("100000000", 9)).toBe("0.1");
    expect(formatUnits(5n, 0)).toBe("5");
    expect(formatUnits(1n, 24)).toBe("0.000000000000000000000001");
    expect(formatUnits(-1500n, 3)).toBe("-1.5");
    expect(parseUnits("20.5", 6)).toBe(20500000n);
    expect(parseUnits(" 7 ", 2)).toBe(700n);
    expect(parseUnits("0.000000000000000000000001", 24)).toBe(1n);
  });

  test("round-trips without float drift", () => {
    for (const [text, decimals] of [
      ["123456789.123456789123456789", 18],
      ["0.1", 1],
      ["99999999999999999999", 0],
    ] as const)
      expect(formatUnits(parseUnits(text, decimals), decimals)).toBe(text);
  });

  test("rejects malformed amounts and excess precision", () => {
    for (const bad of ["", ".", "1.", ".5", "-1", "1e3", "1,000", "abc"]) expect(() => parseUnits(bad, 6)).toThrow();
    expect(() => parseUnits("1.1234567", 6)).toThrow();
  });
});

test("toNumber", () => {
  expect(toNumber("20500000", 6)).toBe(20.5);
  expect(toNumber(0n, 18)).toBe(0);
});

test("isStable", () => {
  for (const s of ["USDC", "USDT", "usdc", "DAI", "USD1", "sUSDC"]) expect(isStable(s)).toBe(true);
  for (const s of ["SOL", "BTC", "ETH", "WIF"]) expect(isStable(s)).toBe(false);
});

test("underCent", () => {
  expect(underCent(0.004, "$")).toBe("<$0.01");
  expect(underCent(-0.004)).toBe("−<0.01");
  expect(underCent(0)).toBeNull();
  expect(underCent(0.01)).toBeNull();
});

describe("formatQuantity", () => {
  test("stables to the cent", () => {
    expect(formatQuantity(1342.184, "USDC")).toBe("1,342.18");
    expect(formatQuantity(5, "USDT")).toBe("5.00");
    expect(formatQuantity(0.004, "USDC")).toBe("<0.01");
  });

  test("others to 4 decimals, 4 significant digits below 1", () => {
    expect(formatQuantity(1.23456, "SOL")).toBe("1.2346");
    expect(formatQuantity(2, "SOL")).toBe("2.00");
    expect(formatQuantity(0.2766, "SOL")).toBe("0.2766");
    expect(formatQuantity(0.00001234, "BTC")).toBe("0.00001234");
    expect(formatQuantity(0.5, "ETH")).toBe("0.50");
    expect(formatQuantity(0, "ETH")).toBe("0.00");
  });

  test("never NaN", () => {
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(formatQuantity(v, "SOL")).toBe("—");
      expect(formatQuantity(v, "USDC")).toBe("—");
    }
  });
});
