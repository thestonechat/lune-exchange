/**
 * Which providers price a swap and which quote is the pick. Every provider that can route the swap is asked at once,
 * each given QUOTE_TIMEOUT_MS: a slow or failing one is left out of this answer, never waited for. Only a real failure
 * (its call failing, whenever it ends) counts against its health (./health.ts): a slow refusal is still a refusal.
 */
import { type DepositProviderId, type Order, parseOrderId, type Quote, type QuoteSet, type WalletProviderId } from "@lune-exchange/shared/contracts/quote";
import { ApiFailure } from "../http";
import { screen } from "../sanctions";
import { isHealthy, isOutage, recordFailure } from "./health";
import { jupiter } from "./jupiter";
import { kyber } from "./kyber";
import { mayan } from "./mayan";
import { nearIntents } from "./near-intents";
import { beats, rank } from "./ranking";
import { relay } from "./relay";
import type { DepositProvider, QuoteSource, SwapInput, WalletProvider } from "./types";
import { within } from "./upstream";

export const QUOTE_TIMEOUT_MS = 2_500;

const SOURCES: readonly QuoteSource[] = [nearIntents, relay, jupiter, kyber, mayan];
const DEPOSIT_PROVIDERS = { "near-intents": nearIntents, relay } satisfies Record<DepositProviderId, DepositProvider>;
const WALLET_PROVIDERS = { relay, jupiter, kyber, mayan } satisfies Record<WalletProviderId, WalletProvider>;

export const depositProvider = (id: DepositProviderId): DepositProvider => DEPOSIT_PROVIDERS[id];
export const walletProvider = (id: WalletProviderId): WalletProvider => WALLET_PROVIDERS[id];

/**
 * An order still waiting for its deposit, read from its provider: what a wallet's "Pay" builds the transfer for. Any
 * order id can be asked for (one made elsewhere too), so its addresses are screened here as well.
 */
export async function openOrder(orderId: string): Promise<Order> {
  const { provider, id } = parseOrderId(orderId);
  const { state, order } = await depositProvider(provider).status(id);
  if (state !== "awaiting_deposit" || Date.parse(order.deposit.deadline) <= Date.now())
    throw new ApiFailure("invalid_request", "This swap no longer takes deposits.");
  screen([order.recipient, order.refundTo], "transact");
  return order;
}

/** Whether the user can take a quote now: a wallet route needs the wallet that holds `from` (and receives, for some). */
function takeable(quote: Quote, source: QuoteSource, input: SwapInput) {
  if (quote.flow === "deposit") return true;
  if (!input.owner) return false;
  return !source.paysSigner || !input.recipient || input.recipient === input.owner;
}

/** The provider's quote, or why not: an outage counts against its health, a refusal for this swap doesn't. */
async function ask(source: QuoteSource, input: SwapInput): Promise<{ quote: Quote; source: QuoteSource }> {
  const asked = source.quote(input);
  asked.catch((error: unknown) => {
    if (isOutage(error)) recordFailure(source.id);
  });
  return { quote: await within(asked, QUOTE_TIMEOUT_MS), source };
}

/** Every quote the user can take, the pick first, and the best one a wallet would unlock if it beats the pick. */
export async function priceSwap(input: SwapInput): Promise<QuoteSet> {
  const able = SOURCES.filter((source) => isHealthy(source.id) && source.flowFor(input) !== null);
  if (able.length === 0) throw new ApiFailure("not_found", `No swap from ${input.from.symbol} to ${input.to.symbol} right now.`);
  const settled = await Promise.allSettled(able.map((source) => ask(source, input)));
  const priced = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const quotes = rank(priced.filter(({ quote, source }) => takeable(quote, source, input)).map(({ quote }) => quote));
  const locked = priced.filter(({ quote, source }) => !takeable(quote, source, input)).map(({ quote }) => quote);
  const best = locked.reduce<Quote | undefined>((top, quote) => (top && !beats(quote, top) ? top : quote), undefined);
  const better = best && beats(best, quotes[0]) ? best : null;
  if (quotes.length > 0 || better) return { quotes, better };
  const reasons = settled.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
  // A refusal says what to change (a bigger amount); an outage only that someone is down.
  throw reasons.find((reason) => !isOutage(reason)) ?? reasons[0] ?? new ApiFailure("not_found", "No swap for this pair right now.");
}
