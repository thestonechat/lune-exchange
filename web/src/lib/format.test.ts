import { expect, test } from "bun:test";
import { formatBps, formatClock, formatEta, formatPct, formatPrice, formatUsd, shortAddress } from "./format";

test("formatUsd never reads $NaN", () => {
  expect(formatUsd(1234.5)).toBe("$1,234.50");
  expect(formatUsd(0)).toBe("$0.00");
  expect(formatUsd(0.004)).toBe("<$0.01");
  expect(formatUsd(-0.004)).toBe("−<$0.01");
  for (const v of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) expect(formatUsd(v)).toBe("—");
});

test("formatPrice keeps small prices readable", () => {
  expect(formatPrice(71.456)).toBe("$71.46");
  expect(formatPrice(0.0000231)).toBe("$0.0000231");
  expect(formatPrice(Number.NaN)).toBe("—");
});

test("formatBps / formatPct", () => {
  expect(formatBps(5)).toBe("0.05%");
  expect(formatBps(23)).toBe("0.23%");
  expect(formatBps(100)).toBe("1%");
  expect(formatPct(0.234)).toBe("0.23%");
  expect(formatPct(12.34)).toBe("12.3%");
});

test("formatEta", () => {
  expect(formatEta(0)).toBe("a few seconds");
  expect(formatEta(12)).toBe("about 10 seconds");
  expect(formatEta(42)).toBe("about 40 seconds");
  expect(formatEta(60)).toBe("about 1 minute");
  expect(formatEta(150)).toBe("about 3 minutes");
});

test("formatClock", () => {
  expect(formatClock(1781)).toBe("29:41");
  expect(formatClock(65)).toBe("1:05");
  expect(formatClock(3900)).toBe("1:05:00");
  expect(formatClock(-5)).toBe("0:00");
  expect(formatClock(9.9)).toBe("0:09");
});

test("shortAddress", () => {
  expect(shortAddress("So11111111111111111111111111111111111111112")).toBe("So11…1112");
  expect(shortAddress("0x1234567890", 2)).toBe("0x…90");
  expect(shortAddress("near")).toBe("near");
  expect(shortAddress("123456789")).toBe("123456789");
});
