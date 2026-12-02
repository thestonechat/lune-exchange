/**
 * Mayan Swift (https://docs.mayan.finance/architecture/swift), between Solana and the EVM chains it runs on, both ways:
 * a quote, then one transaction the user's wallet signs that opens a Swift order (an ERC-20 is approved first, for the
 * exact amount). A driver delivers on the other chain within seconds; an order no driver fills by its deadline refunds
 * to the wallet that sent it, on the chain it came from, as the asset the order locked (ETH becomes WETH, a token USDC).
 *
 * Only Swift: in every pair we priced (Nov 30 2026) it beat MCTP and Fast MCTP on amount and time, and it is the one
 * route that refunds to the sender (MCTP refunds USDC to the recipient, on the other chain).
 *
 * Our fee is Mayan's referrer fee, which Swift takes from the locked asset on the source chain: from an EVM chain it
 * accrues to EVM_FEE_WALLET in Mayan's fee manager (paid out weekly in USDC, USDT or ETH from 10 USDC / 0.01 ETH,
 * else withdrawn at explorer.mayan.finance/withdraw-fee-swift); from Solana it goes straight to FEE_WALLET's token
 * account for that asset, so we only charge it while that account exists (see ./mayan-quote.ts). The SDK is loaded for
 * a swap only: quotes are plain API calls.
 */
import type { Quote } from "@lune-exchange/shared/contracts/quote";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import type { WalletSwap } from "@lune-exchange/shared/contracts/wallet";
import { isAddress } from "viem";
import { evmChainOf } from "../evm";
import { ApiFailure } from "../http";
import { approvalFor, walletChain } from "./evm-swap";
import { evmSwift } from "./mayan-evm";
import { FORWARDER, MAYAN_CHAINS, type MayanQuote, referrerOf, swiftQuote } from "./mayan-quote";
import { solanaSwift } from "./mayan-solana";
import { mayanStatus } from "./mayan-status";
import { confirmSeconds } from "./ranking";
import type { SwapInput, WalletProvider, WalletSwapInput } from "./types";
import { sharedFor, usdOf } from "./upstream";

/** Identical quotes within this window share one call. A Swift quote is good for about a minute; Mayan asks for a fresh one per swap. */
const QUOTE_TTL_MS = 5_000;

/**
 * Mayan's quote in our terms. `expectedAmountOut` is net of every fee, ours included (taken from the locked asset);
 * it is firm only on a Guaranteed Price order (same asset both sides), else an auction's expected result. `minReceive`
 * is the floor the order carries (Mayan's, or the one decoded from the built order). Mayan's ETA starts once the
 * source transaction is confirmed.
 */
export function toQuote(raw: MayanQuote, from: Token, to: Token, minReceive = raw.minReceivedBaseUnits, now = new Date()): Quote {
  return {
    provider: "mayan",
    flow: "wallet",
    firm: raw.swiftAuctionMode === 3,
    send: { token: from, amount: raw.effectiveAmountIn64 },
    receive: { token: to, amount: raw.expectedAmountOutBaseUnits },
    minReceive: { token: to, amount: minReceive },
    // Both sides at the catalog's prices, so their gap is the swap's cost and not two price sources disagreeing.
    sendUsd: usdOf(from, raw.effectiveAmountIn64),
    receiveUsd: usdOf(to, raw.expectedAmountOutBaseUnits),
    feeBps: raw.referrerBps ?? 0,
    deliveryFee: null,
    etaSeconds: confirmSeconds(from.chain.id) + raw.etaSeconds,
    quotedAt: now.toISOString(),
  };
}

/** One side Solana, the other an EVM chain Swift runs on that a wallet here can send from. */
const routable = (token: Token) =>
  token.chain.id === "sol" || (!!MAYAN_CHAINS[token.chain.id] && !!evmChainOf(token.chain.id) && (token.contract === null || isAddress(token.contract)));

const shared = sharedFor<MayanQuote>(QUOTE_TTL_MS);

export const mayan: WalletProvider = {
  id: "mayan",
  flowFor: ({ from, to }) => ((from.chain.id === "sol") !== (to.chain.id === "sol") && routable(from) && routable(to) ? "wallet" : null),
  async quote(input: SwapInput) {
    const raw = await shared(`${input.from.assetId}>${input.to.assetId}:${input.amount}`, () => swiftQuote(input));
    return toQuote(raw, input.from, input.to);
  },
  /** A fresh quote for this owner and recipient, its order built by the SDK, decoded and checked. */
  async swap(input: WalletSwapInput): Promise<WalletSwap> {
    if (mayan.flowFor(input) !== "wallet") throw new ApiFailure("not_found", "No swap for this pair right now.");
    const { from, to, amount, owner } = input;
    const raw = await swiftQuote(input, { owner, recipient: input.recipient });
    const referrer = referrerOf(raw, from);
    if (from.chain.id === "sol") {
      const { minReceive, ...built } = await solanaSwift(raw, input, referrer);
      return { kind: "solana", quote: toQuote(raw, from, to, minReceive.toString()), ...built, track: null };
    }
    const chain = from.chain.id;
    const { transaction, minReceive } = await evmSwift(raw, input, referrer);
    const approval = from.contract ? await approvalFor(chain, from.contract, owner, FORWARDER, amount) : null;
    const quote = toQuote(raw, from, to, minReceive.toString());
    return {
      kind: "evm",
      quote: approval ? { ...quote, etaSeconds: quote.etaSeconds + confirmSeconds(chain) } : quote,
      chain: walletChain(chain),
      approval,
      transaction,
      track: null,
    };
  },
  walletStatus: mayanStatus,
};
