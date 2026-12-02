/**
 * Mayan from an EVM chain: the SDK encodes the Swift order as a call to Mayan's Forwarder, which we decode and check
 * before the browser sees it. ABIs from the SDK's MayanForwarder and MayanSwiftV2 artifacts (16.1.0), as in the
 * Forwarder docs. A source swap (ETH into WETH, a token into USDC) runs through a swap protocol the Forwarder itself
 * only calls when it is on its own allowlist (`swapProtocols`), and reverts below `minMiddleAmount`.
 */
import { CHAINS } from "@lune-exchange/shared/chains";
import type { EvmTransaction } from "@lune-exchange/shared/contracts/wallet";
import { type Address, decodeFunctionData, type Hex, isAddress, isAddressEqual, parseAbi } from "viem";
import { env } from "../env";
import { ApiFailure } from "../http";
import { checkedTransaction } from "./evm-swap";
import { checkOrder, expectedOrder, refused, type SwiftOrder } from "./mayan-order";
import { FORWARDER, type MayanQuote, ZERO_ADDRESS } from "./mayan-quote";
import type { WalletSwapInput } from "./types";

/** Swift V2's source contract, the same on every EVM chain (docs, Swift, "Source Contracts", Nov 30 2026). */
export const SWIFT_V2 = "0x40fFE85A28DC9993541449464d7529a922142960";

const forwarderAbi = parseAbi([
  "struct PermitParams { uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }",
  "function forwardERC20(address tokenIn, uint256 amountIn, PermitParams permitParams, address mayanProtocol, bytes protocolData) payable",
  "function forwardEth(address mayanProtocol, bytes protocolData) payable",
  "function swapAndForwardERC20(address tokenIn, uint256 amountIn, PermitParams permitParams, address swapProtocol, bytes swapData, address middleToken, uint256 minMiddleAmount, address mayanProtocol, bytes mayanData) payable",
  "function swapAndForwardEth(uint256 amountIn, address swapProtocol, bytes swapData, address middleToken, uint256 minMiddleAmount, address mayanProtocol, bytes mayanData) payable",
]);

const swiftAbi = parseAbi([
  "struct OrderParams { uint8 payloadType; bytes32 trader; bytes32 destAddr; uint16 destChainId; bytes32 referrerAddr; bytes32 tokenOut; uint64 minAmountOut; uint64 gasDrop; uint64 cancelFee; uint64 refundFee; uint64 deadline; uint8 referrerBps; uint8 auctionMode; bytes32 random; }",
  "function createOrderWithToken(address tokenIn, uint256 amountIn, OrderParams params, bytes customPayload) returns (bytes32)",
]);

/** A plain order: no payload for the destination to act on. */
const PAYLOAD_DEFAULT = 1;

/** The transaction as the SDK returns it. */
export type BuiltEvm = { to: string; data: string; value: bigint; chainId: number };

const same = (a: string, b: string | null | undefined) => !!b && isAddress(a) && isAddress(b) && isAddressEqual(a as Address, b as Address);

/**
 * Throws unless the Forwarder call sends exactly `amount` of `from` into a Swift V2 order, and the order itself takes
 * exactly `amount` of the token the SDK names: the input as is, else what the source swap makes (ETH when Swift wraps
 * it). Returns that order.
 */
function forwardedOrder(data: Hex, { from, amount }: WalletSwapInput, quote: MayanQuote): SwiftOrder {
  let protocol: string;
  let protocolData: Hex;
  let ok: boolean;
  let orderToken: string;
  const call = decodeFunctionData({ abi: forwarderAbi, data });
  const locked = quote.swiftInputContract;
  switch (call.functionName) {
    case "forwardERC20": {
      const [tokenIn, amountIn, permit, mayanProtocol, mayanData] = call.args;
      ok = same(tokenIn, from.contract) && amountIn === amount && permit.value === 0n;
      [protocol, protocolData, orderToken] = [mayanProtocol, mayanData, tokenIn];
      break;
    }
    case "swapAndForwardERC20": {
      const [tokenIn, amountIn, permit, , , middleToken, , mayanProtocol, mayanData] = call.args;
      ok = same(tokenIn, from.contract) && amountIn === amount && permit.value === 0n && same(middleToken, locked);
      [protocol, protocolData, orderToken] = [mayanProtocol, mayanData, middleToken];
      break;
    }
    case "swapAndForwardEth": {
      const [amountIn, , , middleToken, , mayanProtocol, mayanData] = call.args;
      ok = from.contract === null && amountIn === amount && same(middleToken, locked);
      [protocol, protocolData, orderToken] = [mayanProtocol, mayanData, quote.swiftWrapAndLock ? ZERO_ADDRESS : middleToken];
      break;
    }
    default:
      // forwardEth only ever carries a Swift V1 order.
      throw refused();
  }
  if (!ok || !same(protocol, SWIFT_V2)) throw refused();
  const order = decodeFunctionData({ abi: swiftAbi, data: protocolData });
  const [tokenIn, amountIn, params, customPayload] = order.args;
  if (!same(tokenIn, orderToken) || amountIn !== amount || customPayload !== "0x" || params.payloadType !== PAYLOAD_DEFAULT) throw refused();
  return params;
}

/**
 * The SDK's transaction, checked: sent by the owner to the Forwarder on `from`'s chain with exactly the native coin the
 * swap sends, carrying the order expected. Returns it as the browser gets it, and the least that can arrive.
 */
export function checkEvmSwift(
  built: BuiltEvm,
  input: WalletSwapInput,
  quote: MayanQuote,
  referrer: string | null,
): { transaction: EvmTransaction; minReceive: bigint } {
  const value = input.from.contract ? 0n : input.amount;
  if (built.value !== value || !/^0x(?:[0-9a-fA-F]{2})+$/.test(built.data)) throw refused();
  let order: SwiftOrder;
  try {
    order = forwardedOrder(built.data as Hex, input, quote);
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    throw refused();
  }
  const minReceive = checkOrder(order, expectedOrder(input, quote, referrer), input.to);
  return { transaction: checkedTransaction(input.from.chain.id, input.owner, built, [FORWARDER], value), minReceive };
}

/** The Swift order from an EVM chain, built by the SDK (loaded only now: quotes never need it) and checked. */
export async function evmSwift(quote: MayanQuote, input: WalletSwapInput, referrer: string | null) {
  const chainId = CHAINS[input.from.chain.id]?.evmChainId;
  if (!chainId) throw refused();
  let built: BuiltEvm;
  try {
    const { getSwiftFromEvmTxPayload } = await import("@mayanfinance/swap-sdk");
    // The quote is the API's, whole; the SDK's type is that response. No permit, no payload, refunds to the signer.
    const sdkQuote = quote as unknown as Parameters<typeof getSwiftFromEvmTxPayload>[0];
    const tx = await getSwiftFromEvmTxPayload(sdkQuote, input.owner, input.recipient, referrer, chainId, null, null, env().MAYAN_API_KEY);
    built = { to: String(tx.to), data: String(tx.data), value: BigInt(tx.value ?? 0), chainId: Number(tx.chainId) };
  } catch (error) {
    console.error("Mayan EVM build failed", error instanceof Error ? error.message : error);
    throw new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");
  }
  return checkEvmSwift(built, input, quote, referrer);
}
