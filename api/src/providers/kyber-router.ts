/**
 * KyberSwap's router as we check it: its address, the calldata of a swap decoded against the request, and the
 * `Swapped` event of a mined one. ABI from MetaAggregationRouterV2's verified source (Sourcify, Ethereum, Nov 30 2026).
 */
import type { Money, Token } from "@lune-exchange/shared/contracts/tokens";
import { type Address, decodeEventLog, decodeFunctionData, type Hex, isAddress, isAddressEqual, parseAbi } from "viem";
import { ApiFailure } from "../http";

/** MetaAggregationRouterV2: one address on every chain KyberSwap runs on (docs, "Contracts & Addresses", Nov 30 2026). */
export const ROUTERS = ["0x6131B5fae19EA4f9D964eAc0408E4408b66337b5"] as const;
/** How KyberSwap (and the router) name a chain's native coin. */
export const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";

export const routerAbi = parseAbi([
  "struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "struct SwapExecutionParams { address callTarget; address approveTarget; bytes targetData; SwapDescriptionV2 desc; bytes clientData; }",
  "function swap(SwapExecutionParams execution) payable returns (uint256 returnAmount, uint256 gasUsed)",
  "function swapSimpleMode(address caller, SwapDescriptionV2 desc, bytes executorData, bytes clientData) returns (uint256 returnAmount, uint256 gasUsed)",
  "event Swapped(address sender, address srcToken, address dstToken, address dstReceiver, uint256 spentAmount, uint256 returnAmount)",
]);

/** The router's `desc.flags` we read: a fee on the output token, in bps; extra native coin; a partial fill. */
const FLAG = { partialFill: 0x01n, extraEth: 0x02n, feeOnDst: 0x40n, feeInBps: 0x80n } as const;

export const tokenAddress = (token: Token) => token.contract ?? NATIVE;
export const isRouter = (address: string) => isAddress(address) && ROUTERS.some((router) => isAddressEqual(router, address as Address));
const same = (a: string, b: string) => isAddress(a) && isAddress(b) && isAddressEqual(a as Address, b as Address);

export const refused = () => new ApiFailure("unavailable", "This swap didn't pass Lune's checks, so it was stopped before anything was sent. Try again.");

export type ExpectedSwap = {
  srcToken: string;
  dstToken: string;
  recipient: string;
  amount: bigint;
  /** The least the calldata may let arrive: the quoted amount less our slippage. */
  minReturn: bigint;
  fee: { bps: number; wallet: string } | null;
};

/**
 * The swap's calldata decoded and checked against the request: `swap` (or `swapSimpleMode`) on the router, our tokens,
 * our recipient, the whole amount, a floor no lower than ours, our fee (to our wallet, on the output token) and no one
 * else's. Returns the floor the router enforces, net of the fee (it checks what reaches the recipient).
 */
export function checkSwapData(data: string, expected: ExpectedSwap): bigint {
  let desc: {
    srcToken: string;
    dstToken: string;
    feeReceivers: readonly string[];
    feeAmounts: readonly bigint[];
    dstReceiver: string;
    amount: bigint;
    minReturnAmount: bigint;
    flags: bigint;
  };
  try {
    const call = decodeFunctionData({ abi: routerAbi, data: data as Hex });
    desc = call.functionName === "swap" ? call.args[0].desc : call.args[1];
  } catch {
    throw refused();
  }
  const { fee } = expected;
  const feeOk = fee
    ? (desc.flags & FLAG.feeOnDst) !== 0n &&
      (desc.flags & FLAG.feeInBps) !== 0n &&
      desc.feeReceivers.length === 1 &&
      same(desc.feeReceivers[0] ?? "", fee.wallet) &&
      desc.feeAmounts.length === 1 &&
      desc.feeAmounts[0] === BigInt(fee.bps)
    : desc.feeReceivers.length === 0 && desc.feeAmounts.length === 0;
  if (
    !same(desc.srcToken, expected.srcToken) ||
    !same(desc.dstToken, expected.dstToken) ||
    !same(desc.dstReceiver, expected.recipient) ||
    desc.amount !== expected.amount ||
    desc.minReturnAmount <= 0n ||
    desc.minReturnAmount < expected.minReturn ||
    (desc.flags & (FLAG.partialFill | FLAG.extraEth)) !== 0n ||
    !feeOk
  )
    throw refused();
  return desc.minReturnAmount;
}

type Log = { address: Hex; topics: Hex[]; data: Hex };

/**
 * What a mined swap sent and delivered, from the router's `Swapped` event: the amount taken and what reached the
 * recipient after our fee. `tokenOf` names a token by its address on the chain (`NATIVE` for the coin); unknown: null.
 */
export function swappedIn(logs: Log[], tokenOf: (address: string) => Token | null): { sent: Money | null; received: Money | null; recipient?: string } {
  for (const log of logs) {
    if (!isRouter(log.address)) continue;
    try {
      const { eventName, args } = decodeEventLog({ abi: routerAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
      if (eventName !== "Swapped") continue;
      const [src, dst] = [tokenOf(args.srcToken), tokenOf(args.dstToken)];
      return {
        sent: src && { token: src, amount: args.spentAmount.toString() },
        received: dst && { token: dst, amount: args.returnAmount.toString() },
        recipient: args.dstReceiver,
      };
    } catch {
      // The router's other events (Fee, Exchange, ClientData) aren't in the ABI: not the one we read.
    }
  }
  return { sent: null, received: null };
}
