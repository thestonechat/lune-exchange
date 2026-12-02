/** What a quote means to a person: the rate, the all-in cost and what it's made of. Display math only. */
import type { Quote } from "@lune-exchange/shared/contracts/quote";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { isStable, toNumber } from "@lune-exchange/shared/contracts/units";

/** What the rest of the cost is made of on each provider, in words that don't name it. */
export const OTHER_COST: Record<Quote["provider"], string> = {
  "near-intents": "Swap fee and price impact",
  relay: "Swap fee and price impact",
  jupiter: "Pool fees and price impact",
  kyber: "Pool fees and price impact",
  mayan: "Swap fee and price impact",
};

const value = (money: { token: Token; amount: string }) => toNumber(money.amount, money.token.decimals);

/**
 * The rate, per one of the token that isn't a dollar ("1 SOL ≈ 71.45 USDC"), all fees included: it is what the user
 * actually gets per unit sent. `inverted` flips it.
 */
export function quoteRate(quote: Pick<Quote, "send" | "receive">, inverted = false) {
  const perSend = value(quote.send) > 0 ? value(quote.receive) / value(quote.send) : 0;
  const sendIsBase = isStable(quote.receive.token.symbol) || !isStable(quote.send.token.symbol);
  const base = sendIsBase !== inverted ? quote.send.token : quote.receive.token;
  const counter = base === quote.send.token ? quote.receive.token : quote.send.token;
  const rate = base === quote.send.token ? perSend : perSend > 0 ? 1 / perSend : 0;
  return { base, counter, rate };
}

export type Cost = {
  /** Everything between what is sent and what arrives, in dollars and as a share of what is sent. */
  usd: number;
  pct: number;
  /** Our fee: the configured share of what is sent. */
  oursUsd: number;
  /** The destination chain's network fee for the delivery. */
  deliveryUsd: number;
  /** The rest: the route's own fee (NEAR Intents) and the price it fills at (solvers, pools). */
  otherUsd: number;
};

/** The all-in cost, from the provider's dollar values of both sides; null when it can't price one of them. */
export function costOf(quote: Quote): Cost | null {
  const { sendUsd, receiveUsd } = quote;
  if (sendUsd === null || receiveUsd === null || sendUsd <= 0) return null;
  // The provider's prices can put the output a hair above the input: that's no cost, not a gain.
  const usd = Math.max(0, sendUsd - receiveUsd);
  const oursUsd = (sendUsd * quote.feeBps) / 10_000;
  const deliveryUsd = quote.deliveryFee && quote.receive.token.priceUsd ? value(quote.deliveryFee) * quote.receive.token.priceUsd : 0;
  return { usd, pct: (usd / sendUsd) * 100, oursUsd, deliveryUsd, otherUsd: Math.max(0, usd - oursUsd - deliveryUsd) };
}

/** A fresh quote that pays out more than 0.5% less than the one the user was looking at. */
export function movedAgainst(seen: Pick<Quote, "receive">, next: Pick<Quote, "receive">) {
  const before = Number(seen.receive.amount);
  return before > 0 && (before - Number(next.receive.amount)) / before > 0.005;
}

/** Small rates keep three significant digits (0.00536), never exponent notation. */
export const formatRate = (rate: number, symbol: string, format: (n: number, s: string) => string) =>
  rate > 0 && rate < 0.01 ? rate.toLocaleString("en-US", { maximumSignificantDigits: 3 }) : format(rate, symbol);
