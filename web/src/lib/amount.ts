/**
 * Amount entry: what the user types is a decimal string; what leaves the UI is base units. USD entry converts at the
 * displayed price and rounds down, so it never asks for more than the number shown.
 */
import { formatUnits, parseUnits } from "@lune-exchange/shared/contracts/units";

export type AmountUnit = "token" | "usd";
const USD_DECIMALS = 2;
const MAX_WHOLE_DIGITS = 15;

/**
 * Normalizes typed or pasted text into a decimal string with at most `decimals` places ("007" → "7", "." → "0.").
 * A comma just typed at the end with no dot yet is a comma-locale keyboard's decimal key ("1," → "1."); other commas
 * are thousands separators.
 */
export function cleanAmount(text: string, decimals: number): string {
  const typed = text.trimEnd();
  const decimalComma = typed.endsWith(",") && !typed.includes(".");
  const kept = (decimalComma ? `${typed.slice(0, -1)}.` : typed).replace(/,/g, "").replace(/[^\d.]/g, "");
  const dot = kept.indexOf(".");
  const whole = (dot === -1 ? kept : kept.slice(0, dot)).replace(/^0+(?=\d)/, "").slice(0, MAX_WHOLE_DIGITS);
  if (dot === -1 || decimals === 0) return whole;
  const fraction = kept
    .slice(dot + 1)
    .replace(/\./g, "")
    .slice(0, decimals);
  return `${whole || "0"}.${fraction}`;
}

export const unitDecimals = (unit: AmountUnit, tokenDecimals: number) => (unit === "usd" ? USD_DECIMALS : tokenDecimals);

/** Entry text → base units; null while it is empty or not a number yet. */
export function toBaseUnits(text: string, decimals: number): bigint | null {
  const trimmed = text.endsWith(".") ? text.slice(0, -1) : text;
  if (!trimmed) return null;
  try {
    return parseUnits(trimmed, decimals);
  } catch {
    return null;
  }
}

export function usdToBaseUnits(usd: number, priceUsd: number, decimals: number): bigint {
  const places = Math.min(decimals, 9);
  const units = Math.floor((usd / priceUsd) * 10 ** places);
  return BigInt(units) * 10n ** BigInt(decimals - places);
}

/** What an entry means in token base units, whichever unit it was typed in. */
export function entryToBaseUnits(text: string, unit: AmountUnit, decimals: number, priceUsd: number | null): bigint | null {
  if (unit === "token") return toBaseUnits(text, decimals);
  const usd = Number(text.endsWith(".") ? text.slice(0, -1) : text);
  if (!text || !Number.isFinite(usd) || !priceUsd) return null;
  return usdToBaseUnits(usd, priceUsd, decimals);
}

/** Dollar value of a base-unit amount; null without a price or when the math isn't finite. */
export function baseUnitsToUsd(amount: bigint | string, decimals: number, priceUsd: number | null): number | null {
  if (priceUsd === null) return null;
  const usd = Number(formatUnits(amount, decimals)) * priceUsd;
  return Number.isFinite(usd) ? usd : null;
}

function trimTo(decimal: string, places: number): string {
  const [whole = "0", fraction = ""] = decimal.split(".");
  const cut = fraction.slice(0, places).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole;
}

/** Base units → an entry string, capped to a readable number of places. */
export const baseUnitsToEntry = (amount: bigint, decimals: number, places = Math.min(decimals, 8)) => trimTo(formatUnits(amount, decimals), places);

/** Re-expresses an entry in the other unit when the user flips USD ↔ token. */
export function convertEntry(text: string, from: AmountUnit, decimals: number, priceUsd: number | null): string {
  const base = entryToBaseUnits(text, from, decimals, priceUsd);
  if (base === null || !priceUsd) return "";
  if (from === "usd") return baseUnitsToEntry(base, decimals, Math.min(decimals, 6));
  return trimTo(String(Math.floor((baseUnitsToUsd(base, decimals, priceUsd) ?? 0) * 100) / 100), USD_DECIMALS);
}
