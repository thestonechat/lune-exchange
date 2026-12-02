/**
 * Solana wallets through the Wallet Standard (Phantom, Solflare, Backpack… register themselves in the page). Loaded on
 * demand by ./wallet-store, which holds the state this writes. Used for "Pay with wallet" (the deposit transfer) and
 * for Jupiter swaps, both signed and sent by the wallet.
 */
import { SolanaSignAndSendTransaction } from "@solana/wallet-standard-features";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { StandardConnect, StandardDisconnect, StandardEvents } from "@wallet-standard/features";
import { base58 } from "@/lib/base58";
import { rememberedWallet, rememberWallet, type SolanaWallet, useWallet } from "./wallet-store";

const SOLANA_MAINNET = "solana:mainnet";

const isSolanaWallet = (wallet: Wallet): wallet is SolanaWallet =>
  StandardConnect in wallet.features && SolanaSignAndSendTransaction in wallet.features && wallet.chains.some((chain) => chain === SOLANA_MAINNET);

const { getState, setState } = useWallet;
let started = false;
let stopEvents: (() => void) | undefined;

function attach(wallet: SolanaWallet, accounts: readonly WalletAccount[]) {
  const account = accounts.find((a) => a.chains.includes(SOLANA_MAINNET)) ?? accounts[0] ?? null;
  setState({ wallet: account ? wallet : null, account });
  stopEvents?.();
  stopEvents = wallet.features[StandardEvents]?.on("change", ({ accounts: next }) => {
    if (next) attach(wallet, next);
  });
}

async function open(wallet: SolanaWallet, silent: boolean) {
  setState({ connecting: true });
  try {
    const { accounts } = await wallet.features[StandardConnect].connect(silent ? { silent: true } : undefined);
    attach(wallet, accounts);
    if (accounts.length) rememberWallet("solana", wallet.name);
  } finally {
    setState({ connecting: false });
  }
}

/** Listens for wallets for the life of the page, and reconnects the last one silently. Once. */
export function start() {
  if (started) return;
  started = true;
  const registry = getWallets();
  const refresh = () => {
    const wallets = registry.get().filter(isSolanaWallet);
    setState({ wallets, ready: true });
    const last = rememberedWallet("solana");
    const again = !getState().wallet && !getState().connecting && wallets.find((w) => w.name === last);
    if (again) open(again, true).catch(() => rememberWallet("solana", null));
  };
  refresh();
  registry.on("register", refresh);
  registry.on("unregister", refresh);
}

export const connect = (wallet: SolanaWallet) => open(wallet, false);

export async function disconnect() {
  const { wallet } = getState();
  stopEvents?.();
  rememberWallet("solana", null);
  setState({ wallet: null, account: null });
  await wallet?.features[StandardDisconnect]?.disconnect().catch(() => undefined);
}

export async function signAndSend(transaction: string): Promise<string> {
  const { wallet, account } = getState();
  if (!wallet || !account) throw new Error("Connect a wallet first.");
  const [output] = await wallet.features[SolanaSignAndSendTransaction].signAndSendTransaction({
    account,
    chain: SOLANA_MAINNET,
    transaction: Uint8Array.from(atob(transaction), (c) => c.charCodeAt(0)),
  });
  if (!output) throw new Error("The wallet didn't send the transaction.");
  return base58(output.signature);
}
