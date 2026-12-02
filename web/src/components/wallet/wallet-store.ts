import type { EvmChain, EvmTransaction, WalletSwap } from "@lune-exchange/shared/contracts/wallet";
import type { SolanaSignAndSendTransactionFeature } from "@solana/wallet-standard-features";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { StandardConnectFeature, StandardDisconnectFeature, StandardEventsFeature } from "@wallet-standard/features";
import { create } from "zustand";
import type { EvmWallet } from "./eip1193";

/**
 * The connected wallets, as the page sees them: one Solana wallet and one EVM wallet, side by side. State only:
 * everything that talks to wallets lives in ./wallet-connect (Solana, the Wallet Standard) and ./evm-connect (EVM,
 * EIP-6963), each loaded on first use: when the wallet sheet opens, or after the first paint when a wallet was
 * connected here before (to reconnect it silently).
 */
export type SolanaWallet = Wallet & {
  features: StandardConnectFeature & SolanaSignAndSendTransactionFeature & Partial<StandardDisconnectFeature & StandardEventsFeature>;
};

export type { EvmWallet };
export type Family = "solana" | "evm";

type WalletState = {
  /** The Solana wallets in this browser; empty until the Solana wallet code has loaded (`ready`). */
  wallets: SolanaWallet[];
  ready: boolean;
  wallet: SolanaWallet | null;
  account: WalletAccount | null;
  /** The EVM wallets in this browser; empty until the EVM wallet code has loaded (`evmReady`). */
  evmWallets: EvmWallet[];
  evmReady: boolean;
  evm: { wallet: EvmWallet; address: string } | null;
  /** A connect prompt is up, per family (one wallet's prompt doesn't hold up the other's). */
  connecting: boolean;
  evmConnecting: boolean;
  /** The family of the chain sent from: whose wallet the header shows first when both are connected. */
  focus: Family | null;
  setFocus: (family: Family | null) => void;
  /** The wallet sheet (connect / disconnect) is up. */
  sheet: boolean;
  setSheet: (open: boolean) => void;
};

/** A wallet module, loaded once (and again after a failed load), then started. */
function loader<M extends { start: () => void }>(load: () => Promise<M>): () => Promise<M> {
  let loading: Promise<M> | undefined;
  return () =>
    (loading ??= load().then(
      (module) => {
        module.start();
        return module;
      },
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    ));
}

export const loadWallet = loader(() => import("./wallet-connect"));
export const loadEvmWallet = loader(() => import("./evm-connect"));

export const useWallet = create<WalletState>()((set) => ({
  wallets: [],
  ready: false,
  wallet: null,
  account: null,
  evmWallets: [],
  evmReady: false,
  evm: null,
  connecting: false,
  evmConnecting: false,
  focus: null,
  setFocus: (focus) => set({ focus }),
  sheet: false,
  setSheet: (sheet) => {
    set({ sheet });
    if (!sheet) return;
    void loadWallet().catch(() => undefined);
    void loadEvmWallet().catch(() => undefined);
  },
}));

export const connectWallet = async (wallet: SolanaWallet) => (await loadWallet()).connect(wallet);
export const disconnectWallet = async () => (await loadWallet()).disconnect();
/** Signs and sends one serialized transaction (base64, as our API returns it); resolves with its signature (base58). */
export const signAndSend = async (transaction: string) => (await loadWallet()).signAndSend(transaction);

export const connectEvmWallet = async (wallet: EvmWallet) => (await loadEvmWallet()).connect(wallet);
export const disconnectEvmWallet = async () => (await loadEvmWallet()).disconnect();
/** Puts the EVM wallet on `chain` (switching, or adding it first) and sends the transaction; resolves with its hash. */
export const sendFromEvmWallet = async (chain: EvmChain, transaction: EvmTransaction) => (await loadEvmWallet()).send(chain, transaction);

/** Where an EVM wallet route's swap stands: the approval to sign, the approval confirming, the swap to sign. */
export type EvmSwapStep = "approve" | "approving" | "swap";
/** Sends a wallet route's EVM swap from the EVM wallet (its approval first, if any); resolves with the swap's hash. */
export const swapFromEvmWallet = async (swap: Extract<WalletSwap, { kind: "evm" }>, onStep: (step: EvmSwapStep) => void) =>
  (await loadEvmWallet()).swap(swap, onStep);

const REMEMBERED: Record<Family, string> = { solana: "lune-exchange.wallet", evm: "lune-exchange.evm-wallet" };

/** The wallet to reconnect on the next visit (a Wallet Standard name, an EIP-6963 rdns); null forgets it. */
export function rememberWallet(family: Family, id: string | null) {
  try {
    if (id) localStorage.setItem(REMEMBERED[family], id);
    else localStorage.removeItem(REMEMBERED[family]);
  } catch {
    // Private mode: nothing to remember with.
  }
}

export function rememberedWallet(family: Family): string | null {
  try {
    return localStorage.getItem(REMEMBERED[family]);
  } catch {
    return null;
  }
}

/** Wallets connected here before: load their code once the page is idle, and reconnect them without a prompt. */
export function resumeWallet() {
  const solana = rememberedWallet("solana") !== null;
  const evm = rememberedWallet("evm") !== null;
  if (!solana && !evm) return;
  const load = () => {
    if (solana) void loadWallet().catch(() => undefined);
    if (evm) void loadEvmWallet().catch(() => undefined);
  };
  if ("requestIdleCallback" in window) window.requestIdleCallback(load, { timeout: 2000 });
  else setTimeout(load, 200);
}

/** Something in a wallet step that is said to the user as is (an approval that failed, or hasn't confirmed). */
export class WalletError extends Error {}

/** The user said no in the wallet. 4001: EIP-1193's "user rejected the request"; Solana wallets only say it in words. */
export function cancelled(error: unknown): boolean {
  const { code, message } = (typeof error === "object" && error !== null ? error : {}) as { code?: unknown; message?: unknown };
  return code === 4001 || (typeof message === "string" && /reject|denied|cancel|declin/i.test(message));
}

/** What went wrong in the wallet, in a sentence the user can act on. A refusal is theirs to make, not an error. */
export function walletErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof WalletError) return error.message;
  if (cancelled(error)) return "You cancelled in your wallet. Nothing was sent.";
  return fallback;
}
