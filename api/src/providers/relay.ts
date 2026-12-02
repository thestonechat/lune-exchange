/**
 * Relay (https://docs.relay.link): a relayer fills the swap on the destination chain from its own funds once the
 * deposit lands, and settles against Relay's depository. Two flows (see ./relay-quote.ts for which swap takes which):
 *   - wallet: the connected wallet signs Relay's deposit transaction (cross-chain only), checked here first;
 *   - deposit: a one-time deposit address for the native coin of an EVM chain, refunded on that chain to the user's
 *     own address (./relay-order.ts).
 * Our fee is a Relay app fee to EVM_FEE_WALLET on every route; Relay accrues it (in USDC) for us to claim. Relay adds
 * its own small platform fee; both are already out of the quoted output.
 */

import type { Flow } from "@lune-exchange/shared/contracts/quote";
import type { WalletSwap, WalletSwapStatus } from "@lune-exchange/shared/contracts/wallet";
import { env } from "../env";
import { walletChain } from "./evm-swap";
import { type RelayPrice, type RelayQuote, requestPrice, requestQuote } from "./relay-client";
import { relayExplorerUrl } from "./relay-map";
import { checkRefundTo, depositAddressOf, orderStatus, toOrder } from "./relay-order";
import { checkQuote } from "./relay-protocol";
import { amountBucket, depositable, flowFor, noRoute, routable, scaled, toBody, toQuote, worthAsking } from "./relay-quote";
import { intentStatus, type RelayStatus, requestStatus } from "./relay-status";
import { evmSwap, solanaSwap } from "./relay-tx";
import type { DepositProvider, OrderInput, SwapInput, WalletProvider, WalletSwapInput } from "./types";
import { sharedFor } from "./upstream";

/**
 * Browsing prices (POST /price, on its own budget), shared by pair, flow and amount bucket: while a user types or the
 * quote refreshes, one call a bucket in this window serves everyone.
 */
const PRICE_TTL_MS = 20_000;
/** A quote to act on (POST /quote) is asked for when the user presses Swap; identical ones share it this long. */
const QUOTE_TTL_MS = 10_000;

const prices = sharedFor<RelayPrice>(PRICE_TTL_MS);
const quotes = sharedFor<RelayQuote>(QUOTE_TTL_MS);

/** A firm quote to act on; for the wallet flow, one whose transaction we can pass on. */
function ask(input: SwapInput, flow: Flow): Promise<RelayQuote> {
  const key = `${flow}:${input.from.assetId}>${input.to.assetId}:${input.amount}:${input.owner ?? ""}:${input.recipient ?? ""}:${input.refundTo ?? ""}`;
  return quotes(key, async () => {
    const raw = await requestQuote(toBody(input, flow), input.to.chain.name);
    if (flow === "wallet" && !routable(raw)) throw noRoute();
    return raw;
  });
}

async function swap(input: WalletSwapInput): Promise<WalletSwap> {
  if (flowFor(input) !== "wallet") throw noRoute();
  const raw = await ask(input, "wallet");
  // In the wallet flow a refund goes back to the wallet that sent.
  const order = checkQuote(raw, { ...input, refundTo: input.owner });
  const quote = toQuote(raw, input, "wallet");
  if (input.from.chain.id === "sol") return { kind: "solana", quote, ...(await solanaSwap(input, raw, order)), track: raw.requestId };
  return { kind: "evm", quote, chain: walletChain(input.from.chain.id), ...(await evmSwap(input, raw, order)), track: raw.requestId };
}

/** `failure` is not final (Relay retries the fill or refunds) unless Relay says it won't refund by itself. */
const WALLET_STATES: Record<RelayStatus, WalletSwapStatus["state"]> = {
  waiting: "processing",
  depositing: "processing",
  pending: "processing",
  submitted: "processing",
  failure: "processing",
  success: "success",
  refund: "refunded",
};

/**
 * A sent wallet swap by its request id; with the API key, also who it delivers to. Relay knows a request only once it
 * has seen the transaction, a few seconds after the wallet sent it: until then it is on its way.
 */
async function walletStatus(requestId: string): Promise<WalletSwapStatus> {
  const key = env().RELAY_API_KEY;
  const live = key ? await requestStatus(requestId, key) : await intentStatus(requestId);
  const state = !live ? "processing" : live.stuck ? "failed" : WALLET_STATES[live.status];
  return { state, sent: null, received: null, owner: null, recipient: live?.recipient ?? null, explorerUrl: relayExplorerUrl(requestId) };
}

export const relay: DepositProvider & WalletProvider = {
  id: "relay",
  flowFor,
  /** A browsing price, only where Relay can plausibly win; the user's Swap asks Relay for a firm quote (`order`, `swap`). */
  async quote(input) {
    const flow = flowFor(input);
    if (!flow || !worthAsking(input, flow)) throw noRoute();
    const bucket = `${flow}:${input.from.assetId}>${input.to.assetId}:${amountBucket(input.from, input.amount)}`;
    const price = await prices(bucket, () => requestPrice(toBody(input, flow), input.to.chain.name));
    return toQuote({ details: scaled(price, input.amount) }, input, flow);
  },
  async order(input: OrderInput) {
    if (!depositable(input)) throw noRoute();
    checkRefundTo(input);
    const raw = await ask(input, "deposit");
    return toOrder(toQuote(raw, input, "deposit"), depositAddressOf(raw, input), raw.requestId, input);
  },
  status: orderStatus,
  swap,
  walletStatus: (_chain, ref) => walletStatus(ref),
};
