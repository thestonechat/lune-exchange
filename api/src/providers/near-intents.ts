/**
 * NEAR Intents through the 1Click API. The user sends to a deposit address generated per quote; NEAR Intents'
 * solvers fill the swap and deliver to the user's address, or refund to their refund address. We only relay the
 * request (adding the API key and our fee) and read the status back: no order is stored, the deposit address is the id.
 */

import { CHAINS, explorerUrlOf, placeholderFor } from "@lune-exchange/shared/chains";
import { type Order, type OrderState, type OrderStatus, orderIdOf, type Quote, type TxLink } from "@lune-exchange/shared/contracts/quote";
import type { Money, Token } from "@lune-exchange/shared/contracts/tokens";
import { tokenById } from "../catalog";
import { env, feeBps, intentsAccountOf } from "../env";
import { ApiFailure } from "../http";
import { type OneClickQuote, type OneClickQuoteRequest, OneClickRefusal, type OneClickStatus, oneClick, type statusValues } from "../oneclick";
import { confirmSeconds } from "./ranking";
import type { DepositProvider, OrderInput, SwapInput } from "./types";

/** Price protection: below `minReceive` the swap refunds instead. Chains that confirm slowly get more room. */
export const slippageBps = (from: Token) => (CHAINS[from.chain.id]?.slow ? 100 : 50);

/** How long the deposit address takes deposits. A Bitcoin transfer can take an hour to confirm. */
export const depositWindowMs = (from: Token) => (CHAINS[from.chain.id]?.slow ? 2 * 3_600_000 : 30 * 60_000);
const DRY_WINDOW_MS = 10 * 60_000;

/** Solvers get this long to compete on a real order; browsing takes the first answer (fast, about the same). */
export const ORDER_WAIT_MS = 3_000;

export function toRequest(input: SwapInput, dry: boolean, now = Date.now()): OneClickQuoteRequest {
  const { from, to } = input;
  const bps = feeBps();
  const wallet = env().FEE_WALLET;
  const recipient = input.recipient ?? placeholderFor(to.chain.id);
  const refundTo = input.refundTo ?? placeholderFor(from.chain.id);
  if (!recipient || !refundTo) throw new ApiFailure("invalid_request", "This chain isn't supported.");
  return {
    dry,
    ...(CHAINS[from.chain.id]?.memo ? { depositMode: "MEMO" as const } : {}),
    swapType: "EXACT_INPUT",
    slippageTolerance: slippageBps(from),
    originAsset: from.assetId,
    depositType: "ORIGIN_CHAIN",
    destinationAsset: to.assetId,
    amount: input.amount.toString(),
    refundTo,
    refundType: input.refundType === "intents" ? "INTENTS" : "ORIGIN_CHAIN",
    recipient,
    recipientType: "DESTINATION_CHAIN",
    deadline: new Date(now + (dry ? DRY_WINDOW_MS : depositWindowMs(from))).toISOString(),
    ...(bps > 0 && wallet ? { appFees: [{ recipient: intentsAccountOf(wallet), fee: bps }] } : {}),
    ...(dry ? {} : { quoteWaitingTimeMs: ORDER_WAIT_MS }),
  };
}

const money = (token: Token, amount: string | null | undefined): Money | null => (amount && /^\d+$/.test(amount) ? { token, amount } : null);
const finite = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function toQuote(response: OneClickQuote, from: Token, to: Token): Quote {
  const { quote } = response;
  const delivery = money(to, quote.withdrawFee);
  return {
    provider: "near-intents",
    flow: "deposit",
    // A dry quote is a solver's live price; the order's own quote is what its solver commits to.
    firm: true,
    send: { token: from, amount: quote.amountIn },
    receive: { token: to, amount: quote.amountOut },
    minReceive: { token: to, amount: quote.minAmountOut },
    sendUsd: finite(quote.amountInUsd),
    receiveUsd: finite(quote.amountOutUsd),
    feeBps: feeBps(),
    deliveryFee: delivery && BigInt(delivery.amount) > 0n ? delivery : null,
    // 1Click counts from the confirmed deposit.
    etaSeconds: confirmSeconds(from.chain.id) + quote.timeEstimate,
    quotedAt: new Date(response.timestamp).toISOString(),
  };
}

export function toOrder(response: OneClickQuote, from: Token, to: Token): Order {
  const { depositAddress, depositMemo } = response.quote;
  if (!depositAddress) throw new ApiFailure("unavailable", "Couldn't get a deposit address. Try again.");
  // The deadline we asked for is when refunds begin; the quote's own `deadline` is later (when the address goes
  // inactive, ~72 h on). Users get ours: send before refunds start.
  const deadline = new Date(response.quoteRequest.deadline).toISOString();
  return {
    ...toQuote(response, from, to),
    id: orderIdOf("near-intents", depositAddress),
    provider: "near-intents",
    deposit: { address: depositAddress, memo: depositMemo ?? null, deadline },
    recipient: response.quoteRequest.recipient,
    refundTo: response.quoteRequest.refundTo,
    refundType: response.quoteRequest.refundType === "INTENTS" ? "intents" : "origin_chain",
    signature: response.signature,
  };
}

/** 1Click's refusals, in words a person can act on, pinned to the field to fix. */
export function explain(refusal: OneClickRefusal, input: SwapInput): ApiFailure {
  const said = refusal.message;
  if (/refund/i.test(said))
    return new ApiFailure("invalid_request", `Refunds of ${input.from.symbol} on ${input.from.chain.name} can't be set up right now. Try another token.`);
  if (/recipient/i.test(said)) return new ApiFailure("invalid_request", `Enter a valid ${input.to.chain.name} address.`, "recipient");
  const minimum = /minimum swap amount is (\$[\d,.]+)/i.exec(said)?.[1];
  if (minimum) return new ApiFailure("invalid_request", `Too small to swap. The smallest is ${minimum}.`, "amount");
  if (/too low|too small|amount/i.test(said)) return new ApiFailure("invalid_request", "This amount is too small to swap. Try a bigger amount.", "amount");
  return new ApiFailure("not_found", "No swap for this pair right now. Try another amount or token.");
}

async function ask(input: SwapInput, dry: boolean): Promise<OneClickQuote> {
  try {
    return await oneClick.quote(toRequest(input, dry));
  } catch (error) {
    throw error instanceof OneClickRefusal ? explain(error, input) : error;
  }
}

const STATES: Record<(typeof statusValues)[number], OrderState> = {
  PENDING_DEPOSIT: "awaiting_deposit",
  KNOWN_DEPOSIT_TX: "deposit_seen",
  INCOMPLETE_DEPOSIT: "incomplete_deposit",
  PROCESSING: "processing",
  SUCCESS: "success",
  REFUNDED: "refunded",
  FAILED: "failed",
};

const links = (txs: { hash: string; explorerUrl?: string | null }[] | undefined): TxLink[] =>
  (txs ?? []).map(({ hash, explorerUrl }) => ({ hash, url: explorerUrl && /^https:\/\//.test(explorerUrl) ? explorerUrl : null }));

export async function toStatus(response: OneClickStatus): Promise<OrderStatus> {
  const { quoteRequest } = response.quoteResponse;
  const [from, to] = await Promise.all([tokenById(quoteRequest.originAsset), tokenById(quoteRequest.destinationAsset)]);
  const order = toOrder(response.quoteResponse, from, to);
  const details = response.swapDetails;
  return {
    state: STATES[response.status],
    order,
    updatedAt: new Date(response.updatedAt).toISOString(),
    deposited: money(from, details.depositedAmount),
    delivered: response.status === "SUCCESS" ? money(to, details.amountOut) : null,
    refunded: money(from, details.refundedAmount),
    refundReason: details.refundReason ?? null,
    depositTxs: links(details.originChainTxHashes),
    deliveryTxs: links(details.destinationChainTxHashes),
    explorerUrl: explorerUrlOf(order.deposit.address, order.deposit.memo),
  };
}

async function read(run: () => Promise<OneClickStatus>): Promise<OrderStatus> {
  try {
    return await toStatus(await run());
  } catch (error) {
    if (error instanceof OneClickRefusal) throw new ApiFailure("not_found", "We can't find this swap. Check the link.");
    throw error;
  }
}

export const nearIntents: DepositProvider = {
  id: "near-intents",
  flowFor: ({ from, to }) => (from.assetId !== to.assetId && CHAINS[from.chain.id] && CHAINS[to.chain.id] ? "deposit" : null),
  quote: async (input) => toQuote(await ask(input, true), input.from, input.to),
  order: async (input: OrderInput) => toOrder(await ask(input, false), input.from, input.to),
  status: (orderId, memo) => read(() => oneClick.status(orderId, memo)),
  notifyDeposit: (orderId, txHash, memo) => read(() => oneClick.submitDeposit(orderId, txHash, memo)),
};
