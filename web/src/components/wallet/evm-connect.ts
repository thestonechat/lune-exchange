/**
 * EVM wallets (MetaMask, Rabby, Coinbase Wallet…), found through EIP-6963. Loaded on demand by ./wallet-store, which
 * holds the state this writes. Used for "Pay with wallet" on EVM deposits and for the swaps of wallet routes: our API
 * builds the transactions, the wallet moves to their chain and sends them.
 */
import type { EvmChain, EvmTransaction, WalletSwap } from "@lune-exchange/shared/contracts/wallet";
import { accountsOf, type EvmWallet, ensureChain, sendTransaction, waitForReceipt, watchEvmWallets } from "./eip1193";
import { cancelled, type EvmSwapStep, rememberedWallet, rememberWallet, useWallet, WalletError } from "./wallet-store";

const { getState, setState } = useWallet;
let started = false;
let resumed = false;
let stopEvents: (() => void) | undefined;

/** Follows the wallet's account: another one picked, or this page disconnected in the wallet (none). */
function attach(wallet: EvmWallet, address: string) {
  setState({ evm: { wallet, address } });
  stopEvents?.();
  const onAccounts = (accounts: unknown) => {
    const next = Array.isArray(accounts) ? accounts.find((a): a is string => typeof a === "string") : undefined;
    if (next) {
      setState({ evm: { wallet, address: next } });
      return;
    }
    stopEvents?.();
    rememberWallet("evm", null);
    setState({ evm: null });
  };
  wallet.provider.on?.("accountsChanged", onAccounts);
  stopEvents = () => wallet.provider.removeListener?.("accountsChanged", onAccounts);
}

/** `prompt`: the user asked to connect. Without it, only an account this page already has (a silent reconnect). */
async function open(wallet: EvmWallet, prompt: boolean) {
  if (prompt) setState({ evmConnecting: true });
  try {
    const [address] = await accountsOf(wallet.provider, prompt);
    if (!address) {
      if (prompt) throw new Error("The wallet shared no account.");
      return;
    }
    // A silent reconnect that lands after the user connected a wallet by hand (or is connecting one) yields to it.
    if (!prompt && (getState().evm || getState().evmConnecting)) return;
    attach(wallet, address);
    rememberWallet("evm", wallet.id);
  } finally {
    if (prompt) setState({ evmConnecting: false });
  }
}

/** Listens for wallets for the life of the page, and reconnects the last one silently once it shows up. Once. */
export function start() {
  if (started) return;
  started = true;
  watchEvmWallets(window, (evmWallets) => {
    setState({ evmWallets, evmReady: true });
    const last = rememberedWallet("evm");
    const again = !resumed && !getState().evm && evmWallets.find((w) => w.id === last);
    if (!again) return;
    resumed = true;
    open(again, false).catch(() => rememberWallet("evm", null));
  });
}

export const connect = (wallet: EvmWallet) => open(wallet, true);

export function disconnect() {
  const connected = getState().evm;
  stopEvents?.();
  rememberWallet("evm", null);
  setState({ evm: null });
  // Asks the wallet to forget this page too, where it can (EIP-2255); not awaited: some never answer.
  void connected?.wallet.provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => undefined);
}

/** The connected wallet's provider, on `chain`. */
async function onChain(chain: EvmChain) {
  const connected = getState().evm;
  if (!connected) throw new Error("Connect a wallet first.");
  await ensureChain(connected.wallet.provider, chain);
  return connected.wallet.provider;
}

export async function send(chain: EvmChain, transaction: EvmTransaction): Promise<string> {
  return sendTransaction(await onChain(chain), transaction);
}

/**
 * A wallet route's swap: the exact-amount approval first when it needs one (sent, then confirmed, since the swap fails
 * without it), then the swap itself. `onStep` says which the wallet is on. Resolves with the swap's transaction hash.
 */
export async function swap({ chain, approval, transaction }: Extract<WalletSwap, { kind: "evm" }>, onStep: (step: EvmSwapStep) => void): Promise<string> {
  const provider = await onChain(chain);
  if (!approval) {
    onStep("swap");
    return sendTransaction(provider, transaction);
  }
  onStep("approve");
  const hash = await sendTransaction(provider, approval.transaction);
  onStep("approving");
  const outcome = await waitForReceipt(provider, hash);
  if (outcome === "reverted") throw new WalletError(`The approval failed on ${chain.chainName}. Nothing was swapped.`);
  if (outcome === "timeout") throw new WalletError("The approval hasn't confirmed yet. Check it in your wallet, then press Swap again.");
  onStep("swap");
  try {
    // The wallet may have moved to another chain while the approval confirmed.
    return await sendTransaction(await onChain(chain), transaction);
  } catch (error) {
    if (cancelled(error)) throw new WalletError("The approval went through, but the swap wasn't sent. Press Swap again to send it.");
    throw error;
  }
}
