/**
 * Token amounts. On the wire and in every calculation they are integers in the token's base units, as decimal strings
 * ("100000000" = 0.1 SOL at 9 decimals). Never floats. Floats appear only for display (`toNumber`, `formatQuantity`).
 */

/** Base units → exact decimal string without trailing zeros: (20500000n, 6) → "20.5". */
export function formatUnits(amount: bigint | string, decimals: number): string {
  const value = BigInt(amount);
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return `${value < 0n ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** Decimal string → base units: ("20.5", 6) → 20500000n. Throws on malformed input or too many decimals. */
export function parseUnits(text: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  const fraction = match?.[2] ?? "";
  if (!match?.[1] || fraction.length > decimals) throw new Error(`Invalid amount: ${text}`);
  return BigInt(match[1] + fraction.padEnd(decimals, "0"));
}

/** Base units → number, for display math only. */
export const toNumber = (amount: bigint | string, decimals: number) => Number(formatUnits(amount, decimals));

/** Dollar-like tokens (USDC, USDT, DAI…) read to the cent. */
export const isStable = (symbol: string) => /USD|DAI/i.test(symbol);

/** A nonzero amount that would round to zero cents reads "<0.01" (a tiny fee is still a fee). */
export const underCent = (value: number, unit = "") => (value !== 0 && Math.abs(value) < 0.01 ? `${value < 0 ? "−" : ""}<${unit}0.01` : null);

/**
 * A token quantity as people read it. Dollar-like tokens to the cent ("<0.01" below it); others to 4 decimals, and to
 * 4 significant digits below 1 so small amounts never round away: 1342.18 USDC → "1,342.18", 0.2766 SOL → "0.2766",
 * 0.00001234 BTC → "0.00001234". Never "NaN": a non-finite value reads "—".
 */
export function formatQuantity(value: number, symbol: string): string {
  if (!Number.isFinite(value)) return "—";
  if (isStable(symbol)) return underCent(value) ?? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const abs = Math.abs(value);
  const fixed = value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  if (abs === 0 || abs >= 1) return fixed;
  const significant = value.toLocaleString("en-US", { maximumSignificantDigits: 4 });
  return /\.\d{2}/.test(significant) ? significant : fixed;
}
