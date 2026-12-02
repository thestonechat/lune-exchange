/**
 * EVM wallets through EIP-1193 (a provider's `request`) and EIP-6963 (each wallet announces itself, so several can sit
 * side by side). Plumbing only, no state: ./evm-connect keeps the connected wallet.
 */
import type { EvmChain, EvmTransaction } from "@lune-exchange/shared/contracts/wallet";

export type Eip1193Provider = {
  request(args: { method: string; params?: readonly unknown[] }): Promise<unknown>;
  on?(event: string, listener: (payload: unknown) => void): unknown;
  removeListener?(event: string, listener: (payload: unknown) => void): unknown;
};

/** An EVM wallet in this browser: announced (EIP-6963), or the one at `window.ethereum` when none announces. */
export type EvmWallet = { id: string; name: string; icon: string | null; rdns: string | null; provider: Eip1193Provider };

/** The wallet doesn't know the chain (EIP-3326): add it first. */
const UNKNOWN_CHAIN = 4902;

const ANNOUNCE = "eip6963:announceProvider";
const REQUEST = "eip6963:requestProvider";
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

const isProvider = (value: unknown): value is Eip1193Provider =>
  typeof value === "object" && value !== null && typeof (value as { request?: unknown }).request === "function";

/** Only an inline image: icons are drawn as <img>, and a remote one would tell its server who looked. */
const inlineImage = (icon: unknown) => (typeof icon === "string" && /^data:image\/[\w.+-]+[;,]/i.test(icon) ? icon : null);

/** Wallets that predate EIP-6963 say who they are with flags (several also claim `isMetaMask`: checked last). */
const LEGACY_NAMES = [
  ["isRabby", "Rabby"],
  ["isCoinbaseWallet", "Coinbase Wallet"],
  ["isPhantom", "Phantom"],
  ["isBraveWallet", "Brave Wallet"],
  ["isMetaMask", "MetaMask"],
] as const;

function legacyWallet(provider: unknown): EvmWallet | null {
  if (!isProvider(provider)) return null;
  const flags = provider as Partial<Record<(typeof LEGACY_NAMES)[number][0], unknown>>;
  const name = LEGACY_NAMES.find(([flag]) => flags[flag] === true)?.[1] ?? "Browser wallet";
  return { id: "injected", name, icon: null, rdns: null, provider };
}

type Announcement = { info?: { uuid?: unknown; name?: unknown; icon?: unknown; rdns?: unknown }; provider?: unknown };

/**
 * Calls `onChange` with the EVM wallets in the page: now, and again whenever one announces itself. One entry per
 * wallet (by rdns, else uuid: an announcement repeated replaces the first). With none announced, `window.ethereum`
 * stands in. Returns a function that stops listening.
 */
export function watchEvmWallets(target: EventTarget & { ethereum?: unknown }, onChange: (wallets: EvmWallet[]) => void): () => void {
  const announced = new Map<string, EvmWallet>();
  const emit = () => {
    const legacy = announced.size === 0 ? legacyWallet(target.ethereum) : null;
    onChange(legacy ? [legacy] : [...announced.values()]);
  };
  const onAnnounce = (event: Event) => {
    const { info, provider } = ((event as CustomEvent<Announcement | null>).detail ?? {}) as Announcement;
    const name = typeof info?.name === "string" ? info.name.trim().slice(0, 40) : "";
    const rdns = typeof info?.rdns === "string" && info.rdns ? info.rdns : null;
    const id = rdns ?? (typeof info?.uuid === "string" && info.uuid ? info.uuid : null);
    if (!name || !id || !isProvider(provider)) return;
    announced.set(id, { id, name, icon: inlineImage(info?.icon), rdns, provider });
    emit();
  };
  target.addEventListener(ANNOUNCE, onAnnounce);
  target.dispatchEvent(new Event(REQUEST));
  emit();
  return () => target.removeEventListener(ANNOUNCE, onAnnounce);
}

/** An EIP-1193 error's code; MetaMask Mobile wraps it (`data.originalError.code`). */
export function errorCode(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const { code, data } = error as { code?: unknown; data?: { originalError?: { code?: unknown } } };
  const inner = data?.originalError?.code;
  return typeof inner === "number" ? inner : typeof code === "number" ? code : null;
}

/** The wallet's accounts: asked for (a prompt) or, silently, those already shared with this page. */
export async function accountsOf(provider: Eip1193Provider, prompt: boolean): Promise<string[]> {
  const accounts = await provider.request({ method: prompt ? "eth_requestAccounts" : "eth_accounts" });
  return Array.isArray(accounts) ? accounts.filter((a): a is string => typeof a === "string" && ADDRESS.test(a)) : [];
}

const onChain = async (provider: Eip1193Provider, chainId: string) => {
  const current = await provider.request({ method: "eth_chainId" }).catch(() => null);
  return typeof current === "string" && Number.parseInt(current, 16) === Number.parseInt(chainId, 16);
};

/**
 * Puts the wallet on `chain`: nothing if it's there, else a switch, or adds the chain first when the wallet doesn't
 * know it. Checked again after: a wallet that says yes but stays put would send the deposit on another chain.
 */
export async function ensureChain(provider: Eip1193Provider, chain: EvmChain): Promise<void> {
  if (await onChain(provider, chain.chainId)) return;
  const switchChain = () => provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chain.chainId }] });
  try {
    await switchChain();
  } catch (error) {
    if (errorCode(error) !== UNKNOWN_CHAIN) throw error;
    await provider.request({ method: "wallet_addEthereumChain", params: [chain] });
    await switchChain();
  }
  if (!(await onChain(provider, chain.chainId))) throw new Error(`The wallet didn't switch to ${chain.chainName}.`);
}

/** How a sent transaction ended: confirmed, reverted, or not seen confirmed in time. */
export type ReceiptOutcome = "success" | "reverted" | "timeout";

/** Waits for the transaction's receipt, asking the wallet's node every `everyMs`, for at most `timeoutMs`. */
export async function waitForReceipt(provider: Eip1193Provider, hash: string, { timeoutMs = 180_000, everyMs = 1500 } = {}): Promise<ReceiptOutcome> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    // A node that hiccups is asked again: only the deadline ends the wait.
    const receipt = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null);
    if (typeof receipt === "object" && receipt !== null) return (receipt as { status?: unknown }).status === "0x1" ? "success" : "reverted";
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
  return "timeout";
}

/** Has the wallet sign and send it; resolves with the transaction hash. */
export async function sendTransaction(provider: Eip1193Provider, transaction: EvmTransaction): Promise<string> {
  const hash = await provider.request({ method: "eth_sendTransaction", params: [transaction] });
  if (typeof hash !== "string" || !TX_HASH.test(hash)) throw new Error("The wallet didn't send the transaction.");
  return hash;
}
