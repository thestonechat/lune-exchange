/**
 * Origin-chain refunds on EVM chains (see ./refunds.ts): the numbers an EIP-1559 transfer of the whole balance needs,
 * and the check of the transfer the browser signed. Per chain, the fee the balance must leave room for:
 *   - Gas: eth_estimateGas for a plain transfer to the address typed. That's 21,000 on most chains; on Arbitrum chains
 *     (arb, hood) and ADI the estimate also covers the L1 cost and moves with L1 prices, so anything above 21,000 (those,
 *     or a contract wallet) gets 25% more.
 *   - maxFeePerGas = 2 × the latest base fee + the node's priority fee: room for the base fee to rise for ~6 full blocks.
 *   - The OP Stack (base, op, xlayer) and Scroll also charge an L1 data fee outside gas, which the balance must cover
 *     too: read from the chain's own oracle for a transfer-sized transaction, then doubled.
 */
import type { EvmRefundPrepared } from "@lune-exchange/shared/contracts/refund";
import {
  type Address,
  BaseError,
  ExecutionRevertedError,
  type Hex,
  isAddressEqual,
  type PublicClient,
  parseAbi,
  parseTransaction,
  recoverTransactionAddress,
} from "viem";
import { evmChainOf } from "./evm";
import { ApiFailure } from "./http";
import { evmClient, evmTxUrl } from "./providers/evm-swap";

/** 21,000 gas: a plain transfer to an account with no code, on a chain that charges nothing else in gas. */
const TRANSFER_GAS = 21_000n;
/** A signed EIP-1559 transfer is ~115 bytes: the L1 data fee is read for this many. */
const TX_BYTES = 160;
const OP_ORACLE = "0x420000000000000000000000000000000000000F";
const SCROLL_ORACLE = "0x5300000000000000000000000000000000000002";
const oracleAbi = parseAbi([
  "function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)",
  "function getOperatorFee(uint256 gasUsed) view returns (uint256)",
  "function getL1Fee(bytes data) view returns (uint256)",
]);

async function opStackFee(client: PublicClient, gas: bigint): Promise<bigint> {
  const [l1, operator] = await Promise.all([
    client.readContract({ address: OP_ORACLE, abi: oracleAbi, functionName: "getL1FeeUpperBound", args: [BigInt(TX_BYTES)] }),
    client.readContract({ address: OP_ORACLE, abi: oracleAbi, functionName: "getOperatorFee", args: [gas] }),
  ]);
  return l1 + operator;
}

const scrollFee = (client: PublicClient) =>
  client.readContract({ address: SCROLL_ORACLE, abi: oracleAbi, functionName: "getL1Fee", args: [`0x${"ff".repeat(TX_BYTES)}`] });

/**
 * Rollups that charge an L1 data fee outside gas, by the oracle that prices it (predeploys checked live on every chain
 * in NETWORKS, Nov 30 2026: OP Stack's GasPriceOracle on base, op and xlayer, Scroll's L1GasPriceOracle on scroll).
 */
const L1_FEE: Record<string, (client: PublicClient, gas: bigint) => Promise<bigint>> = {
  base: opStackFee,
  op: opStackFee,
  xlayer: opStackFee,
  scroll: scrollFee,
};

export const evmBalance = (chain: string, address: Address) => evmClient(chain).getBalance({ address });

async function transferGas(client: PublicClient, from: Address, to: Address): Promise<bigint> {
  try {
    const gas = await client.estimateGas({ account: from, to, value: 0n });
    return gas === TRANSFER_GAS ? gas : (gas * 5n) / 4n;
  } catch (error) {
    if (error instanceof BaseError && error.walk((e) => e instanceof ExecutionRevertedError))
      throw new ApiFailure("invalid_request", "This address can't receive the refund. Enter another.", "recipient");
    throw error;
  }
}

/** The transfer's numbers, for a key holding `balance` (> 0). RPC errors are left to the caller. */
export async function prepareEvmRefund(chain: string, from: Address, to: Address, balance: bigint): Promise<EvmRefundPrepared> {
  const client = evmClient(chain);
  const gasLimit = await transferGas(client, from, to);
  const [nonce, block, priority, l1] = await Promise.all([
    client.getTransactionCount({ address: from, blockTag: "pending" }),
    client.getBlock(),
    client.estimateMaxPriorityFeePerGas(),
    L1_FEE[chain]?.(client, gasLimit) ?? 0n,
  ]);
  if (block.baseFeePerGas === null) throw new Error(`${chain} has no base fee`);
  return {
    kind: "evm",
    chainId: Number(evmChainOf(chain)?.chainId),
    nonce,
    gasLimit: gasLimit.toString(),
    maxFeePerGas: (block.baseFeePerGas * 2n + priority).toString(),
    maxPriorityFeePerGas: priority.toString(),
    l1Fee: (l1 * 2n).toString(),
    balance: balance.toString(),
  };
}

export const evmMaxFee = (p: EvmRefundPrepared) => BigInt(p.gasLimit) * BigInt(p.maxFeePerGas) + BigInt(p.l1Fee);

/**
 * The signed refund, if it is exactly one plain transfer of the native coin on `chain` (EIP-1559, no data, no access
 * list), signed by the key at `from`, to `to`; how to broadcast it.
 */
export async function checkEvmRefund(chain: string, from: Address, to: Address, signed: string) {
  const notTransfer = new ApiFailure("invalid_request", "This isn't a refund transfer.");
  if (!/^0x02(?:[0-9a-fA-F]{2})+$/.test(signed)) throw notTransfer;
  const serialized = signed as Hex;
  let signer: Address;
  let tx: ReturnType<typeof parseTransaction>;
  try {
    tx = parseTransaction(serialized);
    signer = await recoverTransactionAddress({ serializedTransaction: serialized as `0x02${string}` });
  } catch {
    throw notTransfer;
  }
  if (
    tx.type !== "eip1559" ||
    BigInt(tx.chainId ?? 0) !== BigInt(evmChainOf(chain)?.chainId ?? -1) ||
    (tx.data !== undefined && tx.data !== "0x") ||
    (tx.accessList?.length ?? 0) > 0 ||
    !tx.to ||
    !isAddressEqual(tx.to, to) ||
    !isAddressEqual(signer, from) ||
    !tx.value
  )
    throw notTransfer;
  return {
    recipient: tx.to,
    send: () => evmClient(chain).sendRawTransaction({ serializedTransaction: serialized }),
    url: (hash: string) => evmTxUrl(chain, hash),
  };
}
