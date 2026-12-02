/**
 * Refund claims (shared/src/contracts/claim.ts): a refund waiting in a refund key's NEAR Intents account goes out as a
 * 1Click order paid from that account. We relay the quote, the transfer to sign and the signature; the key's secret
 * never comes here, so nothing we do can move the funds without the user's browser signing for it.
 */

import { isAddress, placeholderFor } from "@lune-exchange/shared/chains";
import type { Claim, ClaimBalance, ClaimQuoteRequest, ClaimRequest, ClaimSubmitted, SignedIntent } from "@lune-exchange/shared/contracts/claim";
import type { Order, Quote } from "@lune-exchange/shared/contracts/quote";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { z } from "zod";
import { offeredToken, tokenById } from "./catalog";
import { env } from "./env";
import { ApiFailure } from "./http";
import { type OneClickQuote, type OneClickQuoteRequest, OneClickRefusal, type OneClickStatus, oneClick } from "./oneclick";
import { ORDER_WAIT_MS, slippageBps, toOrder, toQuote } from "./providers/near-intents";
import { screen } from "./sanctions";

const VERIFIER = "intents.near";
const TIMEOUT_MS = 8_000;
/** The claim is paid the moment it's signed, so its quote only has to hold for that long. */
const CLAIM_WINDOW_MS = 10 * 60_000;

type ClaimInput = { account: string; from: Token; to: Token; amount: bigint; recipient?: string };

/** A 1Click order paid from the refund account; a failed one refunds back into it. No fee of ours on a refund. */
export function toClaimRequest({ account, from, to, amount, recipient }: ClaimInput, dry: boolean, now = Date.now()): OneClickQuoteRequest {
  const address = recipient ?? placeholderFor(to.chain.id);
  if (!address) throw new ApiFailure("invalid_request", "This chain isn't supported.");
  return {
    dry,
    swapType: "EXACT_INPUT",
    slippageTolerance: slippageBps(from),
    originAsset: from.assetId,
    depositType: "INTENTS",
    destinationAsset: to.assetId,
    amount: amount.toString(),
    refundTo: account,
    refundType: "INTENTS",
    recipient: address,
    recipientType: "DESTINATION_CHAIN",
    deadline: new Date(now + CLAIM_WINDOW_MS).toISOString(),
    ...(dry ? {} : { quoteWaitingTimeMs: ORDER_WAIT_MS }),
  };
}

/** 1Click's refusals of a claim, in words a person can act on. The amount is fixed (the whole refund), so a minimum points to another token. */
export function explainClaim(refusal: OneClickRefusal, input: ClaimInput): ApiFailure {
  const said = refusal.message;
  if (/recipient/i.test(said)) return new ApiFailure("invalid_request", `Enter a valid ${input.to.chain.name} address.`, "recipient");
  if (/too low|too small|minimum|at least/i.test(said))
    return new ApiFailure("invalid_request", `This is less than the smallest amount ${input.to.chain.name} can receive.`, "amount");
  return new ApiFailure("not_found", `No swap to ${input.to.symbol} on ${input.to.chain.name} right now. Try another token.`);
}

async function inputOf(request: ClaimQuoteRequest): Promise<ClaimInput> {
  // The refunded token may no longer be one we offer for new swaps; what it is claimed as must be.
  const [from, to] = await Promise.all([tokenById(request.from), offeredToken(request.to)]);
  if (request.recipient !== undefined && !isAddress(to.chain.id, request.recipient))
    throw new ApiFailure("invalid_request", `Enter a valid ${to.chain.name} address.`, "recipient");
  return { account: request.account, from, to, amount: BigInt(request.amount), recipient: request.recipient };
}

async function ask(input: ClaimInput, dry: boolean): Promise<OneClickQuote> {
  try {
    return await oneClick.quote(toClaimRequest(input, dry));
  } catch (error) {
    throw error instanceof OneClickRefusal ? explainClaim(error, input) : error;
  }
}

/** What the claim delivers. Our fee isn't charged on a claim, so it reads 0. */
export async function claimQuote(request: ClaimQuoteRequest): Promise<Quote> {
  const input = await inputOf(request);
  return { ...toQuote(await ask(input, true), input.from, input.to), feeBps: 0 };
}

/** A firm claim order, and the transfer into its deposit address for the refund key to sign (unsigned: checked by the browser first). */
export async function createClaim(request: ClaimRequest): Promise<Claim> {
  const input = await inputOf(request);
  const order: Order = { ...toOrder(await ask(input, false), input.from, input.to), feeBps: 0 };
  try {
    const { intent } = await oneClick.generateIntent(request.account, order.deposit.address);
    return { order, intent };
  } catch (error) {
    if (error instanceof OneClickRefusal) throw new ApiFailure("unavailable", "The refund couldn't be prepared. Try again in a moment.");
    throw error;
  }
}

const claimPayloadSchema = z.object({
  signer_id: z.string(),
  intents: z.array(z.object({ intent: z.literal("transfer"), receiver_id: z.string() })).length(1),
});

/**
 * What a signed transfer pays, if it is a refund claim: an order funded from the signer's NEAR Intents account that
 * refunds back into it (what /claim makes). Anything else is refused, so our partner key relays claims only; the
 * claim's recipient is screened again here.
 */
async function claimOf(payload: string) {
  const notClaim = new ApiFailure("invalid_request", "This isn't a refund claim.");
  let parsed: z.infer<typeof claimPayloadSchema>;
  try {
    parsed = claimPayloadSchema.parse(JSON.parse(payload));
  } catch {
    throw notClaim;
  }
  const [transfer] = parsed.intents;
  if (!transfer) throw notClaim;
  let claim: OneClickStatus;
  try {
    claim = await oneClick.status(transfer.receiver_id);
  } catch (error) {
    throw error instanceof OneClickRefusal ? notClaim : error;
  }
  const request = claim.quoteResponse.quoteRequest;
  if (request.depositType !== "INTENTS" || request.refundType !== "INTENTS" || request.refundTo !== parsed.signer_id) throw notClaim;
  return request;
}

export async function submitClaim(signed: SignedIntent): Promise<ClaimSubmitted> {
  screen([(await claimOf(signed.payload)).recipient], "transact");
  try {
    return { intentHash: (await oneClick.submitIntent(signed)).intentHash ?? null };
  } catch (error) {
    // 1Click checks the signed transfer against the account first: it says no when the balance is gone or the quote expired.
    if (error instanceof OneClickRefusal)
      throw new ApiFailure("invalid_request", "The refund couldn't be sent. Check it hasn't been claimed already, then try again.");
    throw error;
  }
}

const viewSchema = z.object({ result: z.object({ result: z.array(z.number().int().min(0).max(255)) }) });
const balancesSchema = z.array(z.string().regex(/^\d+$/)).length(1);

/** What a NEAR Intents account holds of one token: `mt_batch_balance_of` on intents.near (a free view call). */
export async function intentsBalance(account: string, assetId: string): Promise<bigint> {
  const unavailable = new ApiFailure("unavailable", "Couldn't read the refund balance right now. Try again in a moment.");
  let body: unknown;
  try {
    const response = await fetch(env().NEAR_RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "balance",
        method: "query",
        params: {
          request_type: "call_function",
          finality: "optimistic",
          account_id: VERIFIER,
          method_name: "mt_batch_balance_of",
          args_base64: Buffer.from(JSON.stringify({ account_id: account, token_ids: [assetId] })).toString("base64"),
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.json();
  } catch {
    throw unavailable;
  }
  const view = viewSchema.safeParse(body);
  if (!view.success) throw unavailable;
  let result: unknown;
  try {
    result = JSON.parse(Buffer.from(view.data.result.result).toString("utf8"));
  } catch {
    throw unavailable;
  }
  const balances = balancesSchema.safeParse(result);
  if (!balances.success) throw unavailable;
  return BigInt(balances.data[0] ?? "0");
}

export async function claimBalance({ account, asset }: { account: string; asset: string }): Promise<ClaimBalance> {
  const [token, amount] = await Promise.all([tokenById(asset), intentsBalance(account, asset)]);
  return { balance: { token, amount: amount.toString() } };
}
