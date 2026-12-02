/**
 * What every EVM wallet route shares: the chain's RPC, an exact-amount approval when the wallet hasn't allowed the
 * spender enough, the swap transaction checked before the browser gets it, and where a sent one stands.
 */
import { CHAINS } from "@lune-exchange/shared/chains";
import type { Money } from "@lune-exchange/shared/contracts/tokens";
import type { EvmApproval, EvmChain, EvmTransaction, WalletSwapStatus } from "@lune-exchange/shared/contracts/wallet";
import { type Address, createPublicClient, encodeFunctionData, erc20Abi, type Hex, http, isAddress, isAddressEqual, type PublicClient } from "viem";
import { evmChainOf, NETWORKS, toQuantity } from "../evm";
import { ApiFailure } from "../http";

const clients = new Map<string, PublicClient>();

/** A read-only client for one of our EVM chains (its public RPC from NETWORKS). */
export function evmClient(chain: string): PublicClient {
  const url = NETWORKS[chain]?.rpcUrls[0];
  if (!url || !CHAINS[chain]?.evmChainId) throw new ApiFailure("invalid_request", "This chain can't be sent from a wallet here.");
  let client = clients.get(chain);
  if (!client) {
    client = createPublicClient({ transport: http(url, { timeout: 8_000, retryCount: 1 }) });
    clients.set(chain, client);
  }
  return client;
}

/** The chain as a wallet adds it, for a chain an EVM wallet can send on. */
export function walletChain(chain: string): EvmChain {
  const evm = evmChainOf(chain);
  if (!evm) throw new ApiFailure("invalid_request", "This chain can't be sent from a wallet here.");
  return evm;
}

const rpcDown = () => new ApiFailure("unavailable", "The network isn't answering right now. Try again in a moment.");

/** Tether's Ethereum USDT: `approve` reverts when changing one non-zero allowance to another. */
const RESET_FIRST = new Set(["eth:0xdac17f958d2ee523a2206206994597c13d831ec7"]);

/**
 * The `approve(spender, amount)` the swap needs first, or null when the wallet already allows `spender` that much.
 * Always the exact amount: never an unlimited allowance.
 */
export async function approvalFor(chain: string, token: string, owner: string, spender: string, amount: bigint): Promise<EvmApproval | null> {
  if (!isAddress(token) || !isAddress(owner) || !isAddress(spender)) throw new ApiFailure("invalid_request", "This swap can't be sent from a wallet here.");
  let allowance: bigint;
  try {
    allowance = await evmClient(chain).readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, spender] });
  } catch {
    throw rpcDown();
  }
  if (allowance >= amount) return null;
  if (allowance > 0n && RESET_FIRST.has(`${chain}:${token.toLowerCase()}`))
    throw new ApiFailure("invalid_request", "Your wallet has a smaller USDT allowance left from another app. Set it to 0 first, then swap.");
  const { chainId } = walletChain(chain);
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] });
  return {
    token,
    spender,
    amount: amount.toString(),
    transaction: { from: owner, to: token, value: "0x0", data: data.toLowerCase(), chainId },
  };
}

/**
 * The swap transaction as the browser gets it, after the checks every route shares: it is sent by `owner` on `chain`,
 * to one of the provider's own contracts, with no more of the native coin than the swap sends. Each provider decodes
 * and checks its calldata (the token out and the recipient) before calling this.
 */
export function checkedTransaction(
  chain: string,
  owner: string,
  tx: { to: string; data: string; value: bigint | string; chainId?: number },
  contracts: readonly string[],
  maxValue: bigint,
): EvmTransaction {
  const evm = walletChain(chain);
  const value = BigInt(tx.value);
  const allowed = isAddress(tx.to) && contracts.some((c) => isAddress(c) && isAddressEqual(c as Address, tx.to as Address));
  if (
    !allowed ||
    (tx.chainId !== undefined && BigInt(tx.chainId) !== BigInt(evm.chainId)) ||
    value < 0n ||
    value > maxValue ||
    !/^0x(?:[0-9a-fA-F]{2})+$/.test(tx.data)
  )
    throw new ApiFailure("unavailable", "This swap didn't pass Lune's checks, so it was stopped before anything was sent. Try again.");
  return { from: owner, to: tx.to, value: toQuantity(value), data: tx.data.toLowerCase(), chainId: evm.chainId };
}

/** A transaction on the chain's explorer. */
export const evmTxUrl = (chain: string, hash: string) => `${NETWORKS[chain]?.blockExplorerUrls[0] ?? "https://blockscan.com"}/tx/${hash}`;

/**
 * Where a sent EVM transaction stands, from its receipt: not mined yet, reverted, or mined (`sent`/`received`, when the
 * provider can read them, are passed in by it).
 */
export async function evmTxStatus(
  chain: string,
  hash: string,
  read?: (logs: { address: Hex; topics: Hex[]; data: Hex }[]) => { sent: Money | null; received: Money | null; recipient?: string },
): Promise<WalletSwapStatus> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new ApiFailure("not_found", "We can't find this swap. Check the link.");
  const base = { sent: null, received: null, owner: null, explorerUrl: evmTxUrl(chain, hash) };
  try {
    const receipt = await evmClient(chain)
      .getTransactionReceipt({ hash: hash as Hex })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "TransactionReceiptNotFoundError") return null;
        throw error;
      });
    if (!receipt) return { ...base, state: "processing" };
    if (receipt.status !== "success") return { ...base, owner: receipt.from, state: "failed" };
    return {
      ...base,
      ...read?.(receipt.logs.map((l) => ({ address: l.address, topics: l.topics as Hex[], data: l.data }))),
      owner: receipt.from,
      state: "success",
    };
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    throw rpcDown();
  }
}
