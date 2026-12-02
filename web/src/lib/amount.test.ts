import { describe, expect, test } from "bun:test";
import { baseUnitsToEntry, baseUnitsToUsd, cleanAmount, convertEntry, entryToBaseUnits, toBaseUnits, unitDecimals, usdToBaseUnits } from "./amount";

describe("cleanAmount", () => {
  test("normalizes typed and pasted text", () => {
    expect(cleanAmount("007", 6)).toBe("7");
    expect(cleanAmount(".", 6)).toBe("0.");
    expect(cleanAmount("1,234.5", 6)).toBe("1234.5");
    expect(cleanAmount("1,", 6)).toBe("1.");
    expect(cleanAmount("1.2.3", 6)).toBe("1.23");
    expect(cleanAmount("$ 12abc", 2)).toBe("12");
    expect(cleanAmount("0.123456789", 6)).toBe("0.123456");
    expect(cleanAmount("1.5", 0)).toBe("1");
    expect(cleanAmount("1234567890123456789", 6)).toBe("123456789012345");
  });
});

test("unitDecimals: USD entry is cents, token entry is the token's decimals", () => {
  expect(unitDecimals("usd", 18)).toBe(2);
  expect(unitDecimals("token", 18)).toBe(18);
});

test("toBaseUnits", () => {
  expect(toBaseUnits("1.5", 6)).toBe(1500000n);
  expect(toBaseUnits("1.", 6)).toBe(1000000n);
  expect(toBaseUnits("", 6)).toBeNull();
  expect(toBaseUnits(".", 6)).toBeNull();
  expect(toBaseUnits("1.1234567", 6)).toBeNull();
});

describe("USD entry", () => {
  test("converts at the price and rounds down", () => {
    expect(usdToBaseUnits(10, 2, 6)).toBe(5000000n);
    expect(usdToBaseUnits(1, 3, 6)).toBe(333333n);
    // Above 9 decimals the precision is capped, the rest padded with zeros.
    expect(usdToBaseUnits(1, 3, 18)).toBe(333333333n * 10n ** 9n);
  });

  test("entryToBaseUnits handles both units", () => {
    expect(entryToBaseUnits("2.5", "token", 9, 140)).toBe(2500000000n);
    expect(entryToBaseUnits("280", "usd", 9, 140)).toBe(2000000000n);
    expect(entryToBaseUnits("280.", "usd", 9, 140)).toBe(2000000000n);
    expect(entryToBaseUnits("280", "usd", 9, null)).toBeNull();
    expect(entryToBaseUnits("", "usd", 9, 140)).toBeNull();
  });

  test("baseUnitsToUsd", () => {
    expect(baseUnitsToUsd(2000000000n, 9, 140)).toBe(280);
    expect(baseUnitsToUsd("1", 6, null)).toBeNull();
  });
});

test("baseUnitsToEntry caps the places", () => {
  expect(baseUnitsToEntry(123456789012n, 9)).toBe("123.45678901");
  expect(baseUnitsToEntry(1500000n, 6)).toBe("1.5");
  expect(baseUnitsToEntry(1999n, 3, 2)).toBe("1.99");
});

test("convertEntry flips between USD and token without asking for more", () => {
  expect(convertEntry("280", "usd", 9, 140)).toBe("2");
  expect(convertEntry("2", "token", 9, 140)).toBe("280");
  expect(convertEntry("1", "token", 6, 0.333333)).toBe("0.33");
  expect(convertEntry("1", "token", 6, null)).toBe("");
  expect(convertEntry("", "usd", 6, 1)).toBe("");
});
