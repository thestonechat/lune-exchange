/**
 * KyberSwap Aggregator (API v1, https://docs.kyberswap.com/developer-guide/aggregator-api), one EVM chain to the same
 * chain: a route, then the router transaction the user's wallet signs (after an exact-amount approval for an ERC-20).
 * It settles in that one transaction, so there is nothing to follow but its hash. Our fee is taken by the router in the
 * swap itself, in the output token, straight to EVM_FEE_WALLET. KyberSwap charges no fee of its own; it keeps what
 * arrives above the quoted amount (positive slippage).
 */
import type { Quote } from "@lune-exchange/shared/contracts/quote";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import type { WalletSwap } from "@lune-exchange/shared/contracts/wallet";
import { isAddress } from "viem";
import { z } from "zod";
import { getCatalog } from "../catalog";
import { env, evmFee } from "../env";
import { evmChainOf } from "../evm";
import { ApiFailure } from "../http";
import { approvalFor, checkedTransaction, evmTxStatus, walletChain } from "./evm-swap";
import { checkSwapData, isRouter, ROUTERS, refused, swappedIn, tokenAddress } from "./kyber-router";
import { confirmSeconds } from "./ranking";
import type { SwapInput, WalletProvider, WalletSwapInput } from "./types";
import { saidIn, sharedFor, upstream, usdOf } from "./upstream";

const PUBLIC_URL = "https://aggregator-api.kyberswap.com";
/** The partner gateway, for KYBER_API_KEY (sent as X-Api-Key): same paths, higher limits. */
const GATEWAY_URL = "https://api.kyberswap.com/swap";
const CLIENT_ID = "lune-exchange";
export const SLIPPAGE_BPS = 50;
/** Identical quotes within this window share one call: keyless, KyberSwap takes about 3 a second. Its docs: reuse a route 5-10 s at most. */
const QUOTE_TTL_MS = 5_000;

/**
 * KyberSwap's name for each of our chains it routes, in its API paths. Checked against its docs and a live route each
 * (Nov 30 2026); Scroll, Gnosis, X Layer and ADI answer 404.
 */
export const KYBER_CHAINS: Record<string, string> = {
  eth: "ethereum",
  base: "base",
  arb: "arbitrum",
  op: "optimism",
  bsc: "bsc",
  pol: "polygon",
  avax: "avalanche",
  bera: "berachain",
  monad: "monad",
  plasma: "plasma",
  hood: "robinhood",
};

const units = z.string().regex(/^\d+$/);
/** Only what we read is checked; the summary goes back to /route/build untouched. */
const routeSchema = z.object({
  data: z.object({
    routeSummary: z.looseObject({ tokenIn: z.string(), amountIn: units, tokenOut: z.string(), amountOut: units }),
    routerAddress: z.string(),
  }),
});
type Route = z.infer<typeof routeSchema>["data"];
const buildSchema = z.object({ data: z.object({ amountOut: units, data: z.string(), routerAddress: z.string(), transactionValue: units }) });

const noRoute = () => new ApiFailure("not_found", "No swap for this pair right now.");

/** What a 4xx means, by KyberSwap's error code: no route (4008, 4010, 4011), an amount it can't take (4005, 4007, 4009). */
function refusal(status: number, body: unknown): ApiFailure {
  const code = typeof body === "object" && body !== null ? (body as { code?: unknown }).code : undefined;
  if (code === 4008 || code === 4010 || code === 4011) return noRoute();
  if (code === 4005 || code === 4007) return new ApiFailure("invalid_request", "This amount is too small to swap. Try a bigger amount.", "amount");
  if (code === 4009) return new ApiFailure("invalid_request", "This amount is too large to swap. Try a smaller amount.", "amount");
  console.error(`KyberSwap answered ${status}: ${saidIn(body)}`);
  return new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");
}

function call<S extends z.ZodType>(chain: string, path: string, schema: S, body?: unknown): Promise<z.output<S>> {
  const key = env().KYBER_API_KEY;
  return upstream("KyberSwap", `${key ? GATEWAY_URL : PUBLIC_URL}/${KYBER_CHAINS[chain]}${path}`, schema, {
    body,
    headers: { "x-client-id": CLIENT_ID, "x-api-key": key },
    refuse: refusal,
  });
}

/** The output less our slippage: the floor the route is built with. */
export const floorOf = (amountOut: string) => (BigInt(amountOut) * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n;

/** KyberSwap's best route now, with our fee on the output token. `origin` (the signing wallet) can unlock better pools. */
async function route(input: SwapInput, origin?: string): Promise<Route> {
  const { from, to, amount } = input;
  const fee = evmFee();
  const params = new URLSearchParams({
    tokenIn: tokenAddress(from),
    tokenOut: tokenAddress(to),
    amountIn: amount.toString(),
    ...(fee ? { feeAmount: String(fee.bps), isInBps: "true", chargeFeeBy: "currency_out", feeReceiver: fee.wallet } : {}),
    ...(origin ? { origin } : {}),
  });
  const { data } = await call(from.chain.id, `/api/v1/routes?${params}`, routeSchema);
  const { routeSummary: summary } = data;
  const echoes = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (!echoes(summary.tokenIn, tokenAddress(from)) || !echoes(summary.tokenOut, tokenAddress(to)) || summary.amountIn !== amount.toString()) throw refused();
  if (summary.amountOut === "0") throw noRoute();
  return data;
}

const shared = sharedFor<Route>(QUOTE_TTL_MS);
const priced = (input: SwapInput) => shared(`${input.from.assetId}>${input.to.assetId}:${input.amount}`, () => route(input));

/** A KyberSwap amount pair in our terms. `receive` is already net of our fee (the router takes it before delivering). */
export function toQuote(from: Token, to: Token, amounts: { send: string; receive: string; min: string }, feeBps: number, now = new Date()): Quote {
  return {
    provider: "kyber",
    flow: "wallet",
    firm: true,
    send: { token: from, amount: amounts.send },
    receive: { token: to, amount: amounts.receive },
    minReceive: { token: to, amount: amounts.min },
    // Both sides at the catalog's prices, so their gap is the swap's cost and not two price sources disagreeing.
    sendUsd: usdOf(from, amounts.send),
    receiveUsd: usdOf(to, amounts.receive),
    feeBps,
    deliveryFee: null,
    // One transaction: delivered when it confirms. An approval first adds one more (see `swap`).
    etaSeconds: confirmSeconds(from.chain.id),
    quotedAt: now.toISOString(),
  };
}

const evmToken = (token: Token) => token.contract === null || isAddress(token.contract);

export const kyber: WalletProvider = {
  id: "kyber",
  flowFor: ({ from, to }) =>
    from.chain.id === to.chain.id && KYBER_CHAINS[from.chain.id] && evmChainOf(from.chain.id) && from.assetId !== to.assetId && evmToken(from) && evmToken(to)
      ? "wallet"
      : null,
  async quote(input) {
    const { routeSummary } = await priced(input);
    return toQuote(
      input.from,
      input.to,
      { send: routeSummary.amountIn, receive: routeSummary.amountOut, min: floorOf(routeSummary.amountOut).toString() },
      evmFee()?.bps ?? 0,
    );
  },
  /** A fresh route built for `owner`, its calldata decoded and checked, and the approval it needs first (if any). */
  async swap(input: WalletSwapInput): Promise<WalletSwap> {
    if (kyber.flowFor(input) !== "wallet") throw noRoute();
    const { from, to, amount, owner, recipient } = input;
    const chain = from.chain.id;
    const { routeSummary, routerAddress } = await route(input, owner);
    if (!isRouter(routerAddress)) throw refused();
    const { data: built } = await call(chain, "/api/v1/route/build", buildSchema, {
      routeSummary,
      sender: owner,
      recipient,
      origin: owner,
      slippageTolerance: SLIPPAGE_BPS,
      source: CLIENT_ID,
    });
    const value = from.contract ? 0n : amount;
    if (!isRouter(built.routerAddress) || BigInt(built.transactionValue) !== value) throw refused();
    const fee = evmFee();
    const min = checkSwapData(built.data, {
      srcToken: tokenAddress(from),
      dstToken: tokenAddress(to),
      recipient,
      amount,
      minReturn: floorOf(built.amountOut),
      fee,
    });
    const transaction = checkedTransaction(chain, owner, { to: built.routerAddress, data: built.data, value }, ROUTERS, value);
    const approval = from.contract ? await approvalFor(chain, from.contract, owner, built.routerAddress, amount) : null;
    const quote = toQuote(from, to, { send: amount.toString(), receive: built.amountOut, min: min.toString() }, fee?.bps ?? 0);
    return {
      kind: "evm",
      quote: approval ? { ...quote, etaSeconds: quote.etaSeconds + confirmSeconds(chain) } : quote,
      chain: walletChain(chain),
      approval,
      transaction,
      track: null,
    };
  },
  /** The swap's receipt; what it took and delivered from the router's `Swapped` event, in our catalog's tokens. */
  async walletStatus(chain, hash) {
    if (!KYBER_CHAINS[chain]) throw new ApiFailure("not_found", "We can't find this swap. Check the link.");
    const tokens = await getCatalog().then(
      (catalog) => catalog.list,
      () => [],
    );
    const tokenOf = (address: string) => tokens.find((t) => t.chain.id === chain && tokenAddress(t).toLowerCase() === address.toLowerCase()) ?? null;
    return evmTxStatus(chain, hash, (logs) => swappedIn(logs, tokenOf));
  },
};
