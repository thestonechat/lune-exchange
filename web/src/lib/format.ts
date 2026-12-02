/** Display formatting. Display math only: never feed these numbers back into a swap. */

import type { Money } from "@lune-exchange/shared/contracts/tokens";
import { formatQuantity, toNumber, underCent } from "@lune-exchange/shared/contracts/units";

export { formatQuantity, toNumber };

/** Tiny className joiner (no tailwind-merge: keep variants non-overlapping instead). */
export const cn = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export const moneyValue = (money: Money) => toNumber(money.amount, money.token.decimals);
export const formatMoney = (money: Money) => `${formatQuantity(moneyValue(money), money.token.symbol)} ${money.token.symbol}`;

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Dollars to the cent: "<$0.01" for a nonzero amount below it, "—" (never "$NaN") for a missing value. */
export const formatUsd = (value: number) => (Number.isFinite(value) ? (underCent(value, "$") ?? usd.format(value)) : "—");
/** Prices below $1 keep three significant digits ($0.0000231). */
export const formatPrice = (value: number) => (!Number.isFinite(value) ? "—" : value >= 1 ? usd.format(value) : `$${value.toPrecision(3)}`);
/** Basis points as a percent: 5 → "0.05%", 23 → "0.23%". */
export const formatBps = (bps: number) => `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
export const formatPct = (pct: number) => `${pct.toLocaleString("en-US", { maximumFractionDigits: pct < 1 ? 2 : 1 })}%`;

export const shortAddress = (address: string, n = 4) => (address.length <= n * 2 + 1 ? address : `${address.slice(0, n)}…${address.slice(-n)}`);

/** "a few seconds", "about 30 seconds", "about 2 minutes". */
export function formatEta(seconds: number): string {
  if (seconds < 10) return "a few seconds";
  if (seconds < 60) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} seconds`;
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/** "29:41" / "1:05:00". */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}
