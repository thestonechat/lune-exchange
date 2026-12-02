/** What the API routes do: turn a request into provider calls. Kept here so routes stay plumbing (see app.ts). */

import { CHAINS, isAddress } from "@lune-exchange/shared/chains";
import { refundAccountSchema } from "@lune-exchange/shared/contracts/claim";
import { type DepositNotice, type OrderRequest, parseOrderId, type QuoteRequest, type QuoteSet } from "@lune-exchange/shared/contracts/quote";
import { parseWalletSwapId, type WalletSwap, type WalletSwapRequest, type WalletSwapStatus } from "@lune-exchange/shared/contracts/wallet";
import { z } from "zod";
import { offeredToken } from "./catalog";
import { buildEvmDeposit } from "./evm";
import { ApiFailure } from "./http";
import { depositProvider, openOrder, priceSwap, walletProvider } from "./providers";
import type { SwapInput } from "./providers/types";
import { buildSolanaDeposit } from "./solana";

const usable = (chain: string, address: string | undefined) => (address && isAddress(chain, address) ? address.trim() : undefined);

async function inputOf(request: Pick<QuoteRequest, "from" | "to" | "amount" | "recipient" | "owner">): Promise<SwapInput> {
  if (request.from === request.to) throw new ApiFailure("invalid_request", "Pick two different tokens.");
  const [from, to] = await Promise.all([offeredToken(request.from), offeredToken(request.to)]);
  return { from, to, amount: BigInt(request.amount), recipient: request.recipient, owner: usable(from.chain.id, request.owner) };
}

/** Every live price, the pick first. A typed address that isn't one yet is left out: the price doesn't depend on it. */
export async function quoteSwap(request: QuoteRequest): Promise<QuoteSet> {
  const input = await inputOf(request);
  return priceSwap({ ...input, recipient: usable(input.to.chain.id, input.recipient) });
}

/**
 * A firm quote with its deposit address. Addresses are checked here first, then by the provider. A refund goes to an
 * address on the chain sent from, or (NEAR Intents only) into the order's refund key account (a 64-hex NEAR Intents
 * account), except from chains whose refunds 1Click only sends on-chain.
 */
export async function createOrder(request: OrderRequest) {
  const { recipient, refundTo, refundType = "origin_chain", provider = "near-intents" } = request;
  // A deposit order is the flow without a wallet: the connected one, if any, only pays it.
  const input = { ...(await inputOf(request)), owner: undefined };
  if (!isAddress(input.to.chain.id, recipient)) throw new ApiFailure("invalid_request", `Enter a valid ${input.to.chain.name} address.`, "recipient");
  if (refundType === "intents" && (provider !== "near-intents" || CHAINS[input.from.chain.id]?.refundsOnChain))
    throw new ApiFailure(
      "invalid_request",
      `Swaps from ${input.from.chain.name} can only be refunded on ${input.from.chain.name}. Receive on an EVM chain or send another token.`,
    );
  const refundable = refundType === "intents" ? refundAccountSchema.safeParse(refundTo).success : isAddress(input.from.chain.id, refundTo);
  if (!refundable) throw new ApiFailure("invalid_request", "This swap's refund address isn't valid. Start the swap again.");
  const chosen = depositProvider(provider);
  if (chosen.flowFor(input) !== "deposit") throw new ApiFailure("not_found", "No swap for this pair right now.");
  return chosen.order({ ...input, recipient: recipient.trim(), refundTo: refundTo.trim(), refundType });
}

export const statusQuerySchema = z.object({ id: z.string().min(1).max(2048), memo: z.string().max(128).optional() });

export function orderStatus({ id: orderId, memo }: z.infer<typeof statusQuerySchema>) {
  const { provider, id } = parseOrderId(orderId);
  return depositProvider(provider).status(id, memo);
}

/** "Pay with wallet": the deposit transfer for an order still taking one, read from its provider. */
export const evmDeposit = async (id: string, owner: string) => buildEvmDeposit(await openOrder(id), owner);
export const solanaDeposit = async (id: string, owner: string) => buildSolanaDeposit(await openOrder(id), owner);

export function noteDeposit({ id: orderId, txHash, memo }: DepositNotice) {
  const { provider, id } = parseOrderId(orderId);
  const chosen = depositProvider(provider);
  return chosen.notifyDeposit ? chosen.notifyDeposit(id, txHash, memo) : chosen.status(id, memo);
}

/** A swap as the transaction(s) the owner's wallet signs: a fresh quote, built and checked for `owner`. */
export async function walletSwap({ provider = "jupiter", ...request }: WalletSwapRequest): Promise<WalletSwap> {
  const input = await inputOf(request);
  const owner = input.owner;
  if (!owner) throw new ApiFailure("invalid_request", `Connect a wallet that holds ${input.from.symbol} on ${input.from.chain.name}.`);
  const recipient = (request.recipient ?? owner).trim();
  if (!isAddress(input.to.chain.id, recipient)) throw new ApiFailure("invalid_request", `Enter a valid ${input.to.chain.name} address.`, "recipient");
  const chosen = walletProvider(provider);
  if (chosen.flowFor({ ...input, recipient }) !== "wallet") throw new ApiFailure("not_found", "No swap for this pair right now.");
  return chosen.swap({ ...input, owner, recipient });
}

export function walletStatus(id: string): Promise<WalletSwapStatus> {
  const parsed = parseWalletSwapId(id);
  if (!parsed) throw new ApiFailure("not_found", "We can't find this swap. Check the link.");
  return walletProvider(parsed.provider).walletStatus(parsed.chain, parsed.ref);
}
