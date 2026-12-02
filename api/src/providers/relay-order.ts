/**
 * Relay orders by deposit address. Relay keeps nothing keyless we could look an order up by before its deposit, and we
 * store nothing, so the order's terms travel in its id, signed with ORDER_SECRET (./order-token.ts): a link can't be
 * altered to show another deposit address. The address is strict (one deposit only) and refunds on the origin chain to
 * `refundTo`, which must be an address of the user's: never Relay's "refund to sender", which can't help a user who
 * sent from an exchange. No `recoveryAddress`: `refundTo` itself can withdraw from Relay's depository if a refund can't
 * be sent, and the only other address we could name would be our own.
 */
import { isAddress, placeholderFor } from "@lune-exchange/shared/chains";
import { type Order, type OrderState, type OrderStatus, orderIdOf, type Quote, type TxLink } from "@lune-exchange/shared/contracts/quote";
import type { Money, Token } from "@lune-exchange/shared/contracts/tokens";
import { PublicKey, SystemInstruction, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { isAddress as isEvmAddress } from "viem";
import { z } from "zod";
import { tokenById } from "../catalog";
import { env } from "../env";
import { ApiFailure } from "../http";
import { depositWindowMs } from "./near-intents";
import { readToken, signToken } from "./order-token";
import type { RelayQuote } from "./relay-client";
import { RELAY_CHAINS, relayExplorerUrl, sameAddress, txUrl } from "./relay-map";
import { checkQuote, refused } from "./relay-protocol";
import { depositAddressStatus, intentStatus, type Live, type RelayStatus } from "./relay-status";
import type { OrderInput } from "./types";
import { usdOf } from "./upstream";

const notFound = () => new ApiFailure("not_found", "We can't find this swap. Check the link.");
const badRefund = () => new ApiFailure("invalid_request", "This swap can only be refunded to a wallet on the chain you send from.");

/** Throws unless `refundTo` is a wallet on the origin chain: not a placeholder, not the "refund to sender" address. */
export function checkRefundTo({ from, refundTo, refundType }: Pick<OrderInput, "from" | "refundTo" | "refundType">) {
  const chain = from.chain.id;
  const origin = RELAY_CHAINS[chain];
  const stand = [origin?.native, placeholderFor(chain)].some((p) => !!p && sameAddress(chain, p, refundTo));
  if (refundType !== "origin_chain" || !origin || stand || !isAddress(chain, refundTo)) throw badRefund();
  if (origin.vm === "evm" && !isEvmAddress(refundTo, { strict: true })) throw badRefund();
  // A Solana refund address must be a key (on the curve) that can sign, should funds wait in Relay's depository.
  if (origin.vm === "svm" && !PublicKey.isOnCurve(new PublicKey(refundTo).toBytes())) throw badRefund();
}

const evmTransferSchema = z.object({ to: z.string(), data: z.string().optional(), value: z.string(), chainId: z.number() });
const solanaStepSchema = z.object({
  instructions: z.array(z.object({ programId: z.string(), keys: z.array(z.object({ pubkey: z.string() })), data: z.string() })),
});

/** The only thing a user does is send `amount` of the native coin to the address: the step must say exactly that. */
function plainTransfer(data: unknown, input: OrderInput, address: string): boolean {
  const origin = RELAY_CHAINS[input.from.chain.id];
  const evm = evmTransferSchema.safeParse(data);
  if (origin?.vm === "evm")
    return (
      evm.success &&
      sameAddress("eth", evm.data.to, address) &&
      (evm.data.data ?? "0x") === "0x" &&
      evm.data.value === input.amount.toString() &&
      evm.data.chainId === origin.id
    );
  if (data === undefined || data === null) return true;
  const sol = solanaStepSchema.safeParse(data);
  const [ix, ...more] = sol.success ? sol.data.instructions : [];
  if (!ix || more.length > 0 || ix.programId !== SystemProgram.programId.toBase58()) return false;
  try {
    const keys = ix.keys.map((k, i) => ({ pubkey: new PublicKey(k.pubkey), isSigner: i === 0, isWritable: true }));
    const transfer = SystemInstruction.decodeTransfer(
      new TransactionInstruction({ programId: SystemProgram.programId, keys, data: Buffer.from(ix.data, "hex") }),
    );
    return transfer.toPubkey.toBase58() === address && transfer.lamports === input.amount;
  } catch {
    return false;
  }
}

/** The quote's strict deposit address, after checking the quote is our swap and its one step a plain transfer to it. */
export function depositAddressOf(raw: RelayQuote, input: OrderInput): string {
  checkQuote(raw, { ...input, orderOptional: true });
  const [step, ...more] = raw.steps;
  const address = step?.depositAddress;
  if (!step || more.length > 0 || step.id !== "deposit" || step.kind !== "transaction" || !address || !isAddress(input.from.chain.id, address)) throw refused();
  if (!plainTransfer(step.data, input, address)) throw refused();
  return address;
}

const units = z.string().regex(/^\d+$/);
/** v1: deposit address, request id, from, to, in, out, min out, recipient, refundTo, deadline (s), eta, quotedAt (s), fee bps. */
const payloadSchema = z.tuple([
  z.literal(1),
  z.string(),
  z.string(),
  z.string(),
  z.string(),
  units,
  units,
  units,
  z.string(),
  z.string(),
  z.number().int(),
  z.number().nonnegative(),
  z.number().int(),
  z.number().int().nonnegative(),
]);
type Payload = z.infer<typeof payloadSchema>;

const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const iso = (s: number) => new Date(s * 1000).toISOString();

export function toOrder(quote: Quote, address: string, requestId: string, input: OrderInput, now = Date.now()): Order {
  const deadline = new Date(now + depositWindowMs(input.from)).toISOString();
  const payload: Payload = [
    1,
    address,
    requestId,
    quote.send.token.assetId,
    quote.receive.token.assetId,
    quote.send.amount,
    quote.receive.amount,
    quote.minReceive.amount,
    input.recipient,
    input.refundTo,
    seconds(deadline),
    quote.etaSeconds,
    seconds(quote.quotedAt),
    quote.feeBps,
  ];
  return {
    ...quote,
    id: orderIdOf("relay", signToken("relay", payload)),
    provider: "relay",
    deposit: { address, memo: null, deadline },
    recipient: input.recipient,
    refundTo: input.refundTo,
    refundType: "origin_chain",
    // Relay signs no quote for a deposit address; its request id is what its support asks for.
    signature: requestId,
  };
}

/** The order a signed id carries, rebuilt (both tokens from the catalog); a token we didn't sign is not found. */
export async function readOrder(token: string): Promise<{ order: Order; requestId: string }> {
  const parsed = payloadSchema.safeParse(readToken("relay", token));
  if (!parsed.success) throw notFound();
  const [, address, requestId, fromId, toId, sent, received, min, recipient, refundTo, deadline, eta, quotedAt, feeBps] = parsed.data;
  const [from, to] = await Promise.all([tokenById(fromId), tokenById(toId)]);
  const order: Order = {
    provider: "relay",
    flow: "deposit",
    firm: true,
    send: { token: from, amount: sent },
    receive: { token: to, amount: received },
    minReceive: { token: to, amount: min },
    sendUsd: usdOf(from, sent),
    receiveUsd: usdOf(to, received),
    feeBps,
    deliveryFee: null,
    etaSeconds: eta,
    quotedAt: iso(quotedAt),
    id: orderIdOf("relay", token),
    deposit: { address, memo: null, deadline: iso(deadline) },
    recipient,
    refundTo,
    refundType: "origin_chain",
    signature: requestId,
  };
  return { order, requestId };
}

/** Relay's status to ours. `failure` is not final (Relay retries or refunds) unless it won't refund by itself. */
const STATES: Record<RelayStatus, OrderState> = {
  waiting: "awaiting_deposit",
  depositing: "deposit_seen",
  pending: "processing",
  submitted: "processing",
  success: "success",
  failure: "processing",
  refund: "refunded",
};

const money = (token: Token, amount: string | null): Money | null => (amount ? { token, amount } : null);
const links = (txs: Live["outTxs"]): TxLink[] => txs.map(({ hash, chainId }) => ({ hash, url: txUrl(chainId, hash) }));

/** Where the order stands. Nothing seen is "awaiting deposit", also after our deadline (the page shows it expired). */
export function toOrderStatus(order: Order, requestId: string, live: Live | null, now = Date.now()): OrderStatus {
  const state: OrderState = !live ? "awaiting_deposit" : live.stuck ? "failed" : STATES[live.status];
  return {
    state,
    order,
    updatedAt: new Date(live?.updatedAt ?? now).toISOString(),
    deposited: money(order.send.token, live?.deposited ?? null),
    delivered: money(order.receive.token, live?.delivered ?? null),
    refunded: money(order.send.token, live?.refunded ?? null),
    refundReason: null,
    depositTxs: links(live?.inTxs ?? []),
    deliveryTxs: links(live?.outTxs ?? []),
    explorerUrl: relayExplorerUrl(requestId),
  };
}

export async function orderStatus(token: string): Promise<OrderStatus> {
  const { order, requestId } = await readOrder(token);
  const key = env().RELAY_API_KEY;
  // With the key, by deposit address (Relay's advice: a deposit can move to a new request); else the quote's request.
  const live = key ? await depositAddressStatus(order.deposit.address, key) : await intentStatus(requestId);
  return toOrderStatus(order, requestId, live);
}
