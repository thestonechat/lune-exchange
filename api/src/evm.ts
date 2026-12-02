/**
 * The deposit as an EVM transaction a connected wallet sends (`eth_sendTransaction`, unsigned, gas left to the
 * wallet): the order's exact amount from the payer to the deposit address. The native coin is a plain value transfer;
 * an ERC-20 is a call to its `transfer(deposit, amount)`. The chain comes with it, as a wallet adds one it doesn't know.
 */
import { CHAINS } from "@lune-exchange/shared/chains";
import type { Order } from "@lune-exchange/shared/contracts/quote";
import type { EvmChain, EvmDeposit, EvmTransaction } from "@lune-exchange/shared/contracts/wallet";
import { ApiFailure } from "./http";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const MAX_UINT256 = 2n ** 256n - 1n;
/** `transfer(address,uint256)` */
const TRANSFER = "0xa9059cbb";

const coin = (name: string, symbol: string) => ({ name, symbol, decimals: 18 });
const ETH = coin("Ether", "ETH");

/**
 * How a wallet adds each chain we take EVM deposits on (EIP-3085): the chain's own public RPC and explorer, checked
 * Nov 30 2026 (MetaMask won't add Ethereum, it has it). Exactly the chains with an `evmChainId` in CHAINS, which gives
 * the id.
 */
export const NETWORKS: Record<string, Omit<EvmChain, "chainId">> = {
  eth: { chainName: "Ethereum", nativeCurrency: ETH, rpcUrls: ["https://ethereum-rpc.publicnode.com"], blockExplorerUrls: ["https://etherscan.io"] },
  base: { chainName: "Base", nativeCurrency: ETH, rpcUrls: ["https://mainnet.base.org"], blockExplorerUrls: ["https://basescan.org"] },
  arb: { chainName: "Arbitrum One", nativeCurrency: ETH, rpcUrls: ["https://arb1.arbitrum.io/rpc"], blockExplorerUrls: ["https://arbiscan.io"] },
  op: { chainName: "OP Mainnet", nativeCurrency: ETH, rpcUrls: ["https://mainnet.optimism.io"], blockExplorerUrls: ["https://optimistic.etherscan.io"] },
  bsc: {
    chainName: "BNB Smart Chain",
    nativeCurrency: coin("BNB", "BNB"),
    rpcUrls: ["https://bsc-dataseed.bnbchain.org"],
    blockExplorerUrls: ["https://bscscan.com"],
  },
  pol: { chainName: "Polygon", nativeCurrency: coin("POL", "POL"), rpcUrls: ["https://polygon.drpc.org"], blockExplorerUrls: ["https://polygonscan.com"] },
  avax: {
    chainName: "Avalanche C-Chain",
    nativeCurrency: coin("Avalanche", "AVAX"),
    rpcUrls: ["https://api.avax.network/ext/bc/C/rpc"],
    blockExplorerUrls: ["https://snowtrace.io"],
  },
  gnosis: { chainName: "Gnosis", nativeCurrency: coin("xDAI", "XDAI"), rpcUrls: ["https://rpc.gnosischain.com"], blockExplorerUrls: ["https://gnosisscan.io"] },
  bera: { chainName: "Berachain", nativeCurrency: coin("BERA", "BERA"), rpcUrls: ["https://rpc.berachain.com"], blockExplorerUrls: ["https://berascan.com"] },
  monad: { chainName: "Monad", nativeCurrency: coin("Monad", "MON"), rpcUrls: ["https://rpc.monad.xyz"], blockExplorerUrls: ["https://monadscan.com"] },
  scroll: { chainName: "Scroll", nativeCurrency: ETH, rpcUrls: ["https://rpc.scroll.io"], blockExplorerUrls: ["https://scrollscan.com"] },
  xlayer: {
    chainName: "X Layer",
    nativeCurrency: coin("OKB", "OKB"),
    rpcUrls: ["https://rpc.xlayer.tech"],
    blockExplorerUrls: ["https://web3.okx.com/explorer/x-layer"],
  },
  plasma: { chainName: "Plasma", nativeCurrency: coin("Plasma", "XPL"), rpcUrls: ["https://rpc.plasma.to"], blockExplorerUrls: ["https://plasmascan.to"] },
  hood: {
    chainName: "Robinhood Chain",
    nativeCurrency: ETH,
    rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"],
    blockExplorerUrls: ["https://robinhoodchain.blockscout.com"],
  },
  adi: {
    chainName: "ADI Chain",
    nativeCurrency: coin("ADI", "ADI"),
    rpcUrls: ["https://rpc.adifoundation.ai"],
    blockExplorerUrls: ["https://explorer.adifoundation.ai"],
  },
};

/** A JSON-RPC quantity: 0x and hex digits, no leading zeros ("0x0" for zero). */
export function toQuantity(value: bigint): string {
  if (value < 0n || value > MAX_UINT256) throw new RangeError("Out of uint256 range");
  return `0x${value.toString(16)}`;
}

const word = (hex: string) => hex.padStart(64, "0");

function address(text: string, what: string): string {
  if (!ADDRESS.test(text)) throw new ApiFailure("invalid_request", `This is not an EVM ${what}.`);
  return text;
}

/** `transfer(to, amount)` calldata: the selector, then both arguments as 32-byte words. */
export function erc20Transfer(to: string, amount: bigint): string {
  if (amount <= 0n || amount > MAX_UINT256) throw new ApiFailure("invalid_request", "This amount can't be sent.");
  return `${TRANSFER}${word(address(to, "address").slice(2).toLowerCase())}${word(amount.toString(16))}`;
}

/** `chainId` pins it: a wallet refuses to send it on any other chain (EIP-1474), whatever its network is by then. */
export function depositTransaction(order: Pick<Order, "send" | "deposit">, from: string, chainId: string): EvmTransaction {
  const amount = BigInt(order.send.amount);
  const { contract } = order.send.token;
  const deposit = address(order.deposit.address, "deposit address");
  return contract
    ? { from, to: address(contract, "token"), value: "0x0", data: erc20Transfer(deposit, amount), chainId }
    : { from, to: deposit, value: toQuantity(amount), chainId };
}

/** The chain as a wallet adds it, for chains whose deposits an EVM wallet can pay; null for the others. */
export function evmChainOf(chain: string): EvmChain | null {
  const id = CHAINS[chain]?.evmChainId;
  const network = NETWORKS[chain];
  return id && network ? { chainId: toQuantity(BigInt(id)), ...network } : null;
}

/** The deposit for an order still taking one (see swaps.ts `evmDeposit`, which reads it from its provider). */
export function buildEvmDeposit(order: Order, owner: string): EvmDeposit {
  const chain = evmChainOf(order.send.token.chain.id);
  if (!chain) throw new ApiFailure("invalid_request", "This swap can't be paid from an EVM wallet. Send it manually instead.");
  return { chain, transaction: depositTransaction(order, owner, chain.chainId) };
}
