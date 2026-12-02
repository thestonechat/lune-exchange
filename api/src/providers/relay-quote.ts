/**
 * Which swaps Relay takes and how, the request we send it, and its quote in our terms.
 *
 * With a connected wallet holding `from`, the wallet signs Relay's deposit, from any EVM chain we build for or Solana, to
 * another chain. Never same-chain: Relay routes those through its router, whose calls we can't check (KyberSwap and
 * Jupiter swap within a chain).
 * Without one, a deposit address, only for the native coin of an EVM chain (or Solana, with RELAY_API_KEY: Relay
 * refuses keyless Solana deposit addresses) to another chain, and only when order links can be signed. A token sent
 * without a wallet stays with NEAR Intents, whose refunds wait in an account the user claims from.
 */
import { placeholderFor } from "@lune-exchange/shared/chains";
import type { Flow, Quote } from "@lune-exchange/shared/contracts/quote";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { isStable } from "@lune-exchange/shared/contracts/units";
import { env, evmFee } from "../env";
import { ApiFailure } from "../http";
import { slippageBps } from "./near-intents";
import { canSign } from "./order-token";
import { confirmSeconds } from "./ranking";
import type { QuoteBody, RelayPrice, RelayQuote } from "./relay-client";
import { currencyOf, isDestination, isOrigin, RELAY_CHAINS } from "./relay-map";
import type { SwapInput } from "./types";
import { usdOf } from "./upstream";

/** Tron's zero address (our shared placeholder) is refused by Relay as "a token contract"; Tron's burn address isn't. */
const TRON_PLACEHOLDER = "TLsV52sRDL79HXGGm9yzwKibb6BeruhUzy";
/** A valid address to price with on `chain` (nothing is ever sent to it). */
export const placeholderOf = (chain: string) => (chain === "tron" ? TRON_PLACEHOLDER : placeholderFor(chain));

export const noRoute = () => new ApiFailure("not_found", "No swap for this pair right now.");

/** A deposit address Relay can open for us, refunded on the origin chain to an address of the user's. */
export function depositable({ from, to }: Pick<SwapInput, "from" | "to">): boolean {
  const origin = RELAY_CHAINS[from.chain.id];
  return (
    canSign() &&
    from.contract === null &&
    from.chain.id !== to.chain.id &&
    isDestination(to.chain.id) &&
    (origin?.vm === "evm" || (from.chain.id === "sol" && !!env().RELAY_API_KEY))
  );
}

export function flowFor(input: SwapInput): Flow | null {
  const { from, to, owner } = input;
  if (from.assetId === to.assetId || !isOrigin(from.chain.id) || !isDestination(to.chain.id)) return null;
  if (owner) return from.chain.id === to.chain.id ? null : "wallet";
  return depositable(input) ? "deposit" : null;
}

/**
 * Where Relay can plausibly win (from the live comparison of every provider): only there is it asked for a price while
 * the user browses, to stay within its rate limits. A route it's never asked for elsewhere (Bitcoin-origin swaps, where
 * its deposit price loses badly, aren't Relay's at all). Tune here.
 */
const WORTH_ASKING: Record<string, (input: SwapInput, flow: Flow) => boolean> = {
  "stablecoins, or one coin between chains, with a wallet": ({ from, to }, flow) =>
    flow === "wallet" && from.chain.id !== to.chain.id && ((isStable(from.symbol) && isStable(to.symbol)) || from.symbol === to.symbol),
  "USDT on Tron": ({ to }) => to.chain.id === "tron" && to.symbol === "USDT",
  // Not to Bitcoin: Relay refuses it from a native coin (Nov 30 2026), and NEAR Intents routes it.
  "deposits of a native coin": ({ to }, flow) => flow === "deposit" && to.chain.id !== "btc",
};

export const worthAsking = (input: SwapInput, flow: Flow) => Object.values(WORTH_ASKING).some((rule) => rule(input, flow));

/** Browsing prices are shared by amounts of about the same dollar value (2 significant digits; of the units, unpriced). */
export function amountBucket(token: Token, amount: bigint): string {
  const usd = usdOf(token, amount.toString());
  const units = amount.toString();
  return usd ? `$${usd.toPrecision(2)}` : `${units.slice(0, 2)}e${units.length}`;
}

/** A price asked for another amount of its bucket, in proportion for `amount` (close: only fixed costs don't scale). */
export function scaled(price: RelayPrice, amount: bigint): RelayPrice {
  const asked = BigInt(price.currencyIn.amount);
  if (asked === amount || asked === 0n) return price;
  const scale = (units: string) => ((BigInt(units) * amount) / asked).toString();
  const { currencyIn, currencyOut } = price;
  return {
    ...price,
    currencyIn: { ...currencyIn, amount: amount.toString() },
    currencyOut: { ...currencyOut, amount: scale(currencyOut.amount), minimumAmount: scale(currencyOut.minimumAmount) },
  };
}

/**
 * The quote request. Slippage as NEAR Intents sets it (50 bps on the fast chains Relay starts from): stated rather
 * than left to Relay's automatic value, so `minReceive` is a floor we chose. Our fee goes to EVM_FEE_WALLET on every
 * route (Relay takes only an EVM app-fee recipient), accrued by Relay and claimed later.
 */
export function toBody(input: SwapInput, flow: Flow): QuoteBody {
  const origin = currencyOf(input.from);
  const destination = currencyOf(input.to);
  const refundTo = input.refundTo ?? placeholderOf(input.from.chain.id);
  const user = flow === "wallet" ? input.owner : refundTo;
  const recipient = input.recipient ?? placeholderOf(input.to.chain.id);
  if (!origin || !destination || !user || !recipient || !refundTo) throw noRoute();
  const fee = evmFee();
  return {
    user,
    recipient,
    originChainId: origin.chainId,
    destinationChainId: destination.chainId,
    originCurrency: origin.currency,
    destinationCurrency: destination.currency,
    amount: input.amount.toString(),
    tradeType: "EXACT_INPUT",
    slippageTolerance: String(slippageBps(input.from)),
    ...(fee ? { appFees: [{ recipient: fee.wallet, fee: String(fee.bps) }] } : {}),
    ...(flow === "deposit" ? { useDepositAddress: true, strict: true, refundTo } : {}),
  };
}

/**
 * Whether we can pass on a wallet route's transaction: only a direct deposit of `from`, no swap before it (which would
 * call a router or programs we can't check). A browsing price doesn't say: such a route is refused when acted on.
 */
export function routable(raw: Pick<RelayQuote, "details">): boolean {
  const leg = raw.details.route?.origin;
  return (
    !leg ||
    (leg.inputCurrency.currency.address === leg.outputCurrency.currency.address && leg.inputCurrency.currency.chainId === leg.outputCurrency.currency.chainId)
  );
}

/**
 * Relay's quote in our terms. `currencyOut` is net of every fee, ours included. A relayer commits to it (the protocol
 * order floors it at `minimumAmount`): firm. Relay counts from the confirmed deposit; a same-chain swap is the one
 * transaction, so its estimate is that transaction's.
 */
export function toQuote(raw: { details: RelayPrice }, input: SwapInput, flow: Flow, now = new Date()): Quote {
  const { from, to } = input;
  const { currencyIn, currencyOut, timeEstimate } = raw.details;
  const confirm = confirmSeconds(from.chain.id);
  return {
    provider: "relay",
    flow,
    firm: true,
    send: { token: from, amount: currencyIn.amount },
    receive: { token: to, amount: currencyOut.amount },
    minReceive: { token: to, amount: currencyOut.minimumAmount },
    sendUsd: usdOf(from, currencyIn.amount),
    receiveUsd: usdOf(to, currencyOut.amount),
    feeBps: evmFee()?.bps ?? 0,
    deliveryFee: null,
    etaSeconds: Math.round(from.chain.id === to.chain.id ? Math.max(confirm, timeEstimate) : confirm + timeEstimate),
    quotedAt: now.toISOString(),
  };
}
