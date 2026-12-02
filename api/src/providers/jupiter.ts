/**
 * Jupiter (Swap API v1, https://dev.jup.ag/docs/swap), Solana to Solana: a quote, then one transaction the user's
 * wallet signs and sends; it settles atomically, so there is no order to follow, only the signature
 * (see ../wallet-swap-status.ts). Our fee is Jupiter's platform fee, paid into a token account FEE_WALLET owns.
 * v1 is superseded by /swap/v2/build (raw instructions, a lower keyless limit): the migration path when v1 goes away.
 */
import type { Quote } from "@lune-exchange/shared/contracts/quote";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import type { WalletSwap } from "@lune-exchange/shared/contracts/wallet";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { z } from "zod";
import { env } from "../env";
import { ApiFailure } from "../http";
import { rpc } from "../solana";
import { WSOL, walletSwapStatus } from "../wallet-swap-status";
import { confirmSeconds } from "./ranking";
import type { SwapInput, WalletProvider, WalletSwapInput } from "./types";
import { sharedFor, upstream, usdOf } from "./upstream";

const BASE_URL = "https://api.jup.ag/swap/v1";
const SLIPPAGE_BPS = 50;
/** Identical quotes within this window share one Jupiter call: the keyless limit is about 100 a minute. */
const QUOTE_TTL_MS = 5_000;
const FEE_ACCOUNT_TTL_MS = 10 * 60_000;

const units = z.string().regex(/^\d+$/);
/** Only what we read is checked; the whole object goes back to /swap untouched. */
const quoteResponseSchema = z.looseObject({
  inAmount: units,
  outAmount: units,
  otherAmountThreshold: units,
  platformFee: z.object({ amount: units, feeBps: z.number().int() }).nullish(),
});
type JupiterQuote = z.infer<typeof quoteResponseSchema>;

const swapResponseSchema = z.object({
  swapTransaction: z.base64(),
  lastValidBlockHeight: z.number().int().nonnegative(),
  simulationError: z.unknown().nullish(),
});

const mintOf = (token: Token) => token.contract ?? WSOL;
const noRoute = () => new ApiFailure("not_found", "No swap for this pair right now.");
const wontLand = () => new ApiFailure("invalid_request", "This swap wouldn't go through from your wallet right now. Check your balance and try again.");

/** `refusal` is what a 400 means for this call: Jupiter answers one for a pair it can't route or a swap it won't build. */
const call = <S extends z.ZodType>(path: string, schema: S, refusal: ApiFailure, body?: unknown): Promise<z.output<S>> =>
  upstream("Jupiter", `${BASE_URL}${path}`, schema, {
    body,
    headers: { "x-api-key": env().JUPITER_API_KEY },
    refuse: (status) => (status === 400 ? refusal : new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.")),
  });

const feeAccounts = new Map<string, { at: number; ok: boolean }>();

/** Whether our fee wallet's classic token account for `mint` exists: Jupiter's fee can only be paid into one that does. */
async function feeAccountFor(owner: PublicKey, mint: string): Promise<string | null> {
  const address = getAssociatedTokenAddressSync(new PublicKey(mint), owner, true, TOKEN_PROGRAM_ID).toBase58();
  const known = feeAccounts.get(address);
  if (known && Date.now() - known.at < FEE_ACCOUNT_TTL_MS) return known.ok ? address : null;
  const account = await rpc().getAccountInfo(new PublicKey(address));
  const ok = !!account?.owner.equals(TOKEN_PROGRAM_ID);
  feeAccounts.set(address, { at: Date.now(), ok });
  return ok ? address : null;
}

/** Where our fee goes for this pair (the output token's account, else the input's), or null for no fee. */
export async function feeAccount(from: Token, to: Token): Promise<string | null> {
  const { FEE_WALLET, FEE_BPS } = env();
  if (!FEE_WALLET || FEE_BPS === 0) return null;
  try {
    const owner = new PublicKey(FEE_WALLET);
    return (await feeAccountFor(owner, mintOf(to))) ?? (await feeAccountFor(owner, mintOf(from)));
  } catch (error) {
    // Without a confirmed account a swap would fail on chain: quote this one without our fee.
    console.error("Jupiter fee account check failed", error instanceof Error ? error.message : error);
    return null;
  }
}

type Priced = { raw: JupiterQuote; feeAccount: string | null };
const shared = sharedFor<Priced>(QUOTE_TTL_MS);

/** Jupiter's quote, shared by identical requests in flight or within a few seconds. */
const priced = (input: SwapInput): Promise<Priced> =>
  shared(`${input.from.assetId}>${input.to.assetId}:${input.amount}`, async () => {
    const account = await feeAccount(input.from, input.to);
    const params = new URLSearchParams({
      inputMint: mintOf(input.from),
      outputMint: mintOf(input.to),
      amount: input.amount.toString(),
      slippageBps: String(SLIPPAGE_BPS),
      ...(account ? { platformFeeBps: String(env().FEE_BPS) } : {}),
    });
    return { raw: await call(`/quote?${params}`, quoteResponseSchema, noRoute()), feeAccount: account };
  });

/** Jupiter's quote in our terms. `outAmount` is already net of our fee and every pool's. */
export function toQuote(raw: JupiterQuote, from: Token, to: Token, now = new Date()): Quote {
  return {
    provider: "jupiter",
    flow: "wallet",
    firm: true,
    send: { token: from, amount: raw.inAmount },
    receive: { token: to, amount: raw.outAmount },
    minReceive: { token: to, amount: raw.otherAmountThreshold },
    // Both sides at the catalog's prices, so their gap is the swap's cost and not two price sources disagreeing.
    sendUsd: usdOf(from, raw.inAmount),
    receiveUsd: usdOf(to, raw.outAmount),
    feeBps: raw.platformFee?.feeBps ?? 0,
    deliveryFee: null,
    etaSeconds: confirmSeconds("sol") + 1,
    quotedAt: now.toISOString(),
  };
}

export const jupiter: WalletProvider = {
  id: "jupiter",
  paysSigner: true,
  flowFor: ({ from, to }) => (from.chain.id === "sol" && to.chain.id === "sol" && from.assetId !== to.assetId ? "wallet" : null),
  quote: async (input) => toQuote((await priced(input)).raw, input.from, input.to),
  /** The swap as a transaction for `owner` to sign, as Jupiter built it; it delivers to the signer. */
  async swap(input: WalletSwapInput): Promise<WalletSwap> {
    if (input.recipient !== input.owner) throw new ApiFailure("invalid_request", "This swap only delivers to the wallet that signs.", "recipient");
    const { raw, feeAccount: account } = await priced(input);
    const built = await call("/swap", swapResponseSchema, wontLand(), {
      quoteResponse: raw,
      userPublicKey: input.owner,
      ...(account ? { feeAccount: account } : {}),
      wrapAndUnwrapSol: true,
      // Also makes Jupiter simulate the swap, so a failing one is caught here instead of in the wallet.
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: { priorityLevelWithMaxLamports: { priorityLevel: "high", maxLamports: 200_000, global: false } },
    });
    if (built.simulationError) throw wontLand();
    return {
      kind: "solana",
      quote: toQuote(raw, input.from, input.to),
      transaction: built.swapTransaction,
      lastValidBlockHeight: built.lastValidBlockHeight,
      track: null,
    };
  },
  // Without the block height the link carried, a signature not seen yet stays "processing".
  walletStatus: (_chain, sig) => walletSwapStatus(sig, Number.MAX_SAFE_INTEGER),
};
