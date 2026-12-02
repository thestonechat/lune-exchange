/**
 * A Swift order as we check it, whichever chain opens it: who gets a refund, who receives and on which chain, the token
 * out, the least it may deliver, and whose referrer fee at what rate. What we expect comes from the request; what the
 * SDK encoded is decoded by ./mayan-evm.ts and ./mayan-solana.ts and compared with it here.
 */
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { PublicKey } from "@solana/web3.js";
import { type Hex, isAddress, pad, toHex } from "viem";
import { ApiFailure } from "../http";
import { MAYAN_CHAINS, type MayanQuote, ZERO_ADDRESS } from "./mayan-quote";
import type { WalletSwapInput } from "./types";

export const ZERO32: Hex = `0x${"00".repeat(32)}`;

export const refused = () => new ApiFailure("unavailable", "This swap didn't pass Lune's checks, so it was stopped before anything was sent. Try again.");

/** An address as a Swift order carries it, 32 bytes: a Solana key as is, an EVM address left-padded; zero for a native coin. */
export function bytes32(chain: string, address: string | null): Hex {
  if (address === null || address === ZERO_ADDRESS) return ZERO32;
  if (chain === "sol") return toHex(new PublicKey(address).toBytes());
  if (!isAddress(address, { strict: false })) throw new Error(`Not an EVM address: ${address}`);
  return pad(address.toLowerCase() as Hex, { size: 32 });
}

/** The fields of a Swift order we check, as decoded from either chain. */
export type SwiftOrder = {
  /** Who the order refunds: the wallet that signs. */
  trader: Hex;
  destAddr: Hex;
  destChainId: number;
  tokenOut: Hex;
  /** In the output token's units, capped at 8 decimals (Swift's normalized amounts). */
  minAmountOut: bigint;
  gasDrop: bigint;
  referrerAddr: Hex;
  referrerBps: number;
};

/** Swift amounts carry at most 8 decimals: one order unit in the token's base units. */
const scaleOf = (token: Token) => 10n ** BigInt(token.decimals - Math.min(token.decimals, 8));

/** The order this swap must open, given its quote and the wallet its fee goes to. */
export function expectedOrder({ from, to, owner, recipient }: WalletSwapInput, quote: MayanQuote, referrer: string | null): SwiftOrder {
  const destChainId = MAYAN_CHAINS[to.chain.id]?.wormhole;
  if (destChainId === undefined) throw refused();
  let destAddr: Hex;
  try {
    destAddr = bytes32(to.chain.id, recipient);
  } catch {
    throw new ApiFailure("invalid_request", `Enter a valid ${to.chain.name} address.`, "recipient");
  }
  return {
    trader: bytes32(from.chain.id, owner),
    destAddr,
    destChainId,
    tokenOut: bytes32(to.chain.id, to.contract),
    // Mayan's floor, cut to Swift's 8 decimals as the SDK does.
    minAmountOut: BigInt(quote.minReceivedBaseUnits) / scaleOf(to),
    gasDrop: 0n,
    referrerAddr: bytes32(from.chain.id, referrer),
    referrerBps: quote.referrerBps ?? 0,
  };
}

/**
 * Throws unless `order` is the one expected (its floor at least the quoted one, never zero). Returns that floor in the
 * output token's base units: the least that can arrive.
 */
export function checkOrder(order: SwiftOrder, expected: SwiftOrder, to: Token): bigint {
  const sameBytes = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();
  if (
    !sameBytes(order.trader, expected.trader) ||
    !sameBytes(order.destAddr, expected.destAddr) ||
    order.destChainId !== expected.destChainId ||
    !sameBytes(order.tokenOut, expected.tokenOut) ||
    order.minAmountOut < expected.minAmountOut ||
    order.minAmountOut === 0n ||
    order.gasDrop !== expected.gasDrop ||
    !sameBytes(order.referrerAddr, expected.referrerAddr) ||
    order.referrerBps !== expected.referrerBps
  )
    throw refused();
  return order.minAmountOut * scaleOf(to);
}
