/**
 * Mayan's price API (https://docs.mayan.finance/integration/quote-api), Swift only: the chains we route through it, its
 * quote for a swap with our fee as its referrer fee, and what its refusals mean. The quote is checked to be the swap we
 * asked for, then kept whole: the SDK builds the order from it.
 */
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { z } from "zod";
import { env, evmFee } from "../env";
import { ApiFailure } from "../http";
import { rpc } from "../solana";
import { WSOL } from "../wallet-swap-status";
import type { SwapInput } from "./types";
import { saidIn, upstream } from "./upstream";

/** The pinned @mayanfinance/swap-sdk version (api/package.json): the API shapes its quotes for the SDK that builds them. */
export const SDK_VERSION = "16_1_0";
const PRICE_URL = "https://price-api.mayan.finance/v3";
/** Mayan's Forwarder, the one entry point for EVM swaps, at this address on every EVM chain (docs, Chains & Contracts, Nov 30 2026). */
export const FORWARDER = "0x337685fdaB40D39bd02028545a4FfA7D287cC3E2";
/** Mayan's main Solana program, which the API wants named (as the SDK does). */
const SOLANA_PROGRAM = "FC4eXxkyrMPTjiYUpp4EAnkmwMbQyZ6NDCh1kfLn6vsf";
/** How Mayan names a native coin, on Solana too. */
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
/** Swift's slippage on cross-chain quotes: 1%, the floor a driver must beat or the order is refunded (exact-out quotes ignore it). */
const SLIPPAGE_BPS = 100;
const FEE_ACCOUNT_TTL_MS = 10 * 60_000;

/**
 * Our chains Swift runs on: Mayan's name for each and the Wormhole chain id its orders carry. Checked against its docs and
 * GET /v3/chains (origin and destination active, Nov 30 2026). Linea, Unichain and HyperEVM are Mayan's but not ours.
 */
export const MAYAN_CHAINS: Record<string, { name: string; wormhole: number }> = {
  sol: { name: "solana", wormhole: 1 },
  eth: { name: "ethereum", wormhole: 2 },
  bsc: { name: "bsc", wormhole: 4 },
  pol: { name: "polygon", wormhole: 5 },
  avax: { name: "avalanche", wormhole: 6 },
  arb: { name: "arbitrum", wormhole: 23 },
  op: { name: "optimism", wormhole: 24 },
  base: { name: "base", wormhole: 30 },
  monad: { name: "monad", wormhole: 48 },
};

const units = z.string().regex(/^\d+$/);
const tokenSchema = z.looseObject({ contract: z.string(), decimals: z.number().int() });
/** Only what we read is checked; the whole quote goes to the SDK untouched. Amounts read in base units, never the floats. */
const quoteSchema = z.looseObject({
  type: z.string(),
  swiftVersion: z.string().nullish(),
  gasless: z.boolean(),
  fromChain: z.string(),
  toChain: z.string(),
  fromToken: tokenSchema,
  toToken: tokenSchema,
  effectiveAmountIn64: units,
  expectedAmountOutBaseUnits: units,
  minReceivedBaseUnits: units,
  etaSeconds: z.number().nonnegative(),
  gasDrop: z.number(),
  referrerBps: z.number().int().nonnegative().nullish(),
  protocolBps: z.number().int().nonnegative().nullish(),
  /** 3: Guaranteed Price, exactly `expectedAmountOut` arrives; 2: an auction, at least `minAmountOut`. */
  swiftAuctionMode: z.number().int().nullish(),
  /** The asset the order locks on the source chain (the input, or what it is swapped into first). */
  swiftInputContract: z.string().nullish(),
  swiftInputContractStandard: z.string().nullish(),
  /** ETH in: the SDK names the order's token as the zero address, not `swiftInputContract` (Swift V2 wraps and locks it). */
  swiftWrapAndLock: z.boolean().nullish(),
});
export type MayanQuote = z.infer<typeof quoteSchema>;
const responseSchema = z.object({ quotes: z.array(quoteSchema) });

export const tokenOf = (token: Token) => token.contract ?? ZERO_ADDRESS;
const noRoute = () => new ApiFailure("not_found", "No swap for this pair right now.");

/** Mayan's refusals (406 with a code): an amount outside what Swift carries now, or no route. */
function refusal(input: SwapInput) {
  return (status: number, body: unknown): ApiFailure => {
    const { code, data } = (typeof body === "object" && body !== null ? body : {}) as {
      code?: unknown;
      data?: { minAmountIn?: unknown; maxAmountIn?: unknown };
    };
    const { symbol } = input.from;
    if (code === "AMOUNT_TOO_SMALL") {
      const min = data?.minAmountIn;
      return new ApiFailure(
        "invalid_request",
        typeof min === "number" ? `Too small to swap. The smallest is about ${min} ${symbol}.` : "This amount is too small to swap. Try a bigger amount.",
        "amount",
      );
    }
    if (code === "AMOUNT_TOO_LARGE") {
      const max = data?.maxAmountIn;
      return new ApiFailure(
        "invalid_request",
        typeof max === "number"
          ? `Too large to swap right now. The largest is about ${max} ${symbol}.`
          : "This amount is too large to swap. Try a smaller amount.",
        "amount",
      );
    }
    if (status === 406) return noRoute();
    console.error(`Mayan answered ${status}: ${saidIn(body)}`);
    return new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");
  };
}

/**
 * Our fee wallet per network, at our rate. Mayan pays the fee on the chain the route pays it on (Swift: the source chain)
 * to that network's wallet, and quotes no fee where we have none; the quote's `referrerBps` says what applied.
 */
function referrers(withSolana: boolean) {
  const evm = evmFee();
  const { FEE_WALLET, FEE_BPS } = env();
  return {
    ...(evm ? { evm: [{ address: evm.wallet, bps: evm.bps }] } : {}),
    ...(withSolana && FEE_WALLET && FEE_BPS > 0 ? { solana: [{ address: FEE_WALLET, bps: FEE_BPS }] } : {}),
  };
}

/** The wallet a quote's referrer fee goes to (the source chain's), or null when it carries none. */
export function referrerOf(quote: MayanQuote, from: Token): string | null {
  if (!quote.referrerBps) return null;
  const wallet = from.chain.id === "sol" ? env().FEE_WALLET : evmFee()?.wallet;
  if (!wallet) throw noRoute();
  return wallet;
}

const same = (chain: string, a: string, b: string) => (chain === "sol" ? a === b : a.toLowerCase() === b.toLowerCase());

/** Whether `quote` is the swap asked for: chains, tokens (and their decimals, as amounts are read in base units), amount, no extras. */
function echoes(quote: MayanQuote, { from, to, amount }: SwapInput): boolean {
  return (
    quote.fromChain === MAYAN_CHAINS[from.chain.id]?.name &&
    quote.toChain === MAYAN_CHAINS[to.chain.id]?.name &&
    same(from.chain.id, quote.fromToken.contract, tokenOf(from)) &&
    same(to.chain.id, quote.toToken.contract, tokenOf(to)) &&
    quote.fromToken.decimals === from.decimals &&
    quote.toToken.decimals === to.decimals &&
    quote.effectiveAmountIn64 === amount.toString() &&
    quote.gasDrop === 0 &&
    [0, env().FEE_BPS].includes(quote.referrerBps ?? 0)
  );
}

/** Who sends and who receives, for a quote that is about to be built (Mayan checks the recipient's token account). */
type Parties = { owner: string; recipient: string };

async function ask(input: SwapInput, withSolana: boolean, parties?: Parties): Promise<MayanQuote> {
  const { from, to, amount } = input;
  const key = env().MAYAN_API_KEY;
  const fees = referrers(withSolana);
  const body = {
    amountIn64: amount.toString(),
    fromChain: MAYAN_CHAINS[from.chain.id]?.name,
    fromToken: tokenOf(from),
    toChain: MAYAN_CHAINS[to.chain.id]?.name,
    toToken: tokenOf(to),
    slippageBps: SLIPPAGE_BPS,
    // Swift only (see ./mayan.ts); every other route is off, as the raw API defaults them (the SDK turns them on).
    swift: true,
    mctp: false,
    fastMctp: false,
    wormhole: false,
    shuttle: false,
    monoChain: false,
    blink: false,
    gasless: false,
    guaranteedOutput: true,
    solanaProgram: SOLANA_PROGRAM,
    forwarderAddress: FORWARDER,
    sdkVersion: SDK_VERSION,
    ...(Object.keys(fees).length > 0 ? { referrers: fees } : {}),
    ...(parties ? { destinationAddress: parties.recipient, swapperAddress: parties.owner } : {}),
  };
  // The key goes where Mayan reads it, the query (the SDK does the same); upstream logs only the path.
  const url = `${PRICE_URL}/quote${key ? `?apiKey=${encodeURIComponent(key)}` : ""}`;
  const { quotes } = await upstream("Mayan", url, responseSchema, { body, refuse: refusal(input) });
  const [best] = quotes
    .filter((q) => q.type === "SWIFT" && q.swiftVersion === "V2" && !q.gasless)
    .sort((a, b) => (BigInt(b.expectedAmountOutBaseUnits) > BigInt(a.expectedAmountOutBaseUnits) ? 1 : -1));
  if (!best || !echoes(best, input)) throw noRoute();
  return best;
}

const feeAccounts = new Map<string, { at: number; open: boolean }>();

/**
 * Whether FEE_WALLET's token account for the asset a Solana order locks exists. Mayan pays a Solana referrer fee into it
 * when the order unlocks, and loses the fee when there is none (docs, Fees & Earning): then we quote without our fee.
 */
async function feeAccountOpen(quote: MayanQuote): Promise<boolean> {
  const { FEE_WALLET } = env();
  if (!FEE_WALLET) return false;
  const locked = quote.swiftInputContract;
  const mint = !locked || locked === ZERO_ADDRESS ? WSOL : locked;
  const program = quote.swiftInputContractStandard === "spl2022" ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const address = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(FEE_WALLET), true, program);
  const known = feeAccounts.get(address.toBase58());
  if (known && Date.now() - known.at < FEE_ACCOUNT_TTL_MS) return known.open;
  try {
    const open = !!(await rpc().getAccountInfo(address))?.owner.equals(program);
    feeAccounts.set(address.toBase58(), { at: Date.now(), open });
    if (!open) console.warn(`Mayan: FEE_WALLET has no token account for ${mint}, so Solana swaps locking it carry no fee.`);
    return open;
  } catch (error) {
    console.error("Mayan fee account check failed", error instanceof Error ? error.message : error);
    return false;
  }
}

/** Mayan's best Swift quote for the swap, with our fee wherever Mayan can pay it. */
export async function swiftQuote(input: SwapInput, parties?: Parties): Promise<MayanQuote> {
  const quote = await ask(input, true, parties);
  if (input.from.chain.id !== "sol" || !quote.referrerBps || (await feeAccountOpen(quote))) return quote;
  return ask(input, false, parties);
}
