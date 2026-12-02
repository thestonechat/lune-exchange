import { useEffect, useState } from "react";
import { Sheet } from "../ui/sheet";
import { EVM_WALLETS, type Page, SOLANA_WALLETS } from "./wallet-catalog";
import { ComingSoon, FamilyGroup, type FoundWallet } from "./wallet-options";
import { connectEvmWallet, connectWallet, disconnectEvmWallet, disconnectWallet, useWallet } from "./wallet-store";

/** A legacy EVM wallet (no EIP-6963) brings no icon: the known one stands in. */
const knownIcon = (name: string) => [...EVM_WALLETS, ...SOLANA_WALLETS].find((w) => w.name === name)?.icon ?? null;

/**
 * Connect a Solana wallet and an EVM wallet (one of each), or see and disconnect them. Grouped by chain family, then
 * what's coming. Opened from the header, "Pay with your wallet" and "Connect a wallet to get more"; loaded the
 * first time it opens.
 */
export function WalletSheet() {
  const { sheet, setSheet, ready, wallets, wallet, account, evmReady, evmWallets, evm, connecting, evmConnecting } = useWallet();
  const [failed, setFailed] = useState<string | null>(null);
  const [page, setPage] = useState<(Page & { phone: boolean }) | null>(null);
  // Read on each open (the page may have moved on), without the fragment: an order's `#rk=` refund key never leaves
  // this browser, and wallet links reach the wallet makers' servers.
  useEffect(() => {
    if (!sheet) return;
    const { origin, host, pathname, search } = window.location;
    setPage({ url: `${origin}${pathname}${search}`, origin, host: `${host}${pathname}${search}`, phone: window.matchMedia("(pointer: coarse)").matches });
  }, [sheet]);
  const close = () => {
    setSheet(false);
    setFailed(null);
  };
  const connect = (w: FoundWallet) => {
    setFailed(null);
    w.connect().then(close, () => setFailed(w.key));
  };

  const solanaFound: FoundWallet[] = wallets.map((w) => ({ key: `sol:${w.name}`, name: w.name, icon: w.icon, rdns: null, connect: () => connectWallet(w) }));
  const evmFound: FoundWallet[] = evmWallets.map((w) => ({
    key: `evm:${w.id}`,
    name: w.name,
    icon: w.icon ?? knownIcon(w.name),
    rdns: w.rdns,
    connect: () => connectEvmWallet(w),
  }));
  // A phone browser with no wallet in it: the wallets' apps can open this page in their own browser.
  const openInApp = !!page?.phone && ready && evmReady && wallets.length === 0 && evmWallets.length === 0;
  const shared = { page, openInApp, failed, onConnect: connect };

  return (
    <Sheet wide open={sheet} onClose={close} title={account || evm ? "Your wallets" : "Connect a wallet"}>
      <div className="flex flex-col gap-5 pb-4">
        {openInApp && (
          <p className="text-[14px] text-muted text-pretty">
            No wallet in this browser. Open this page in your wallet's app, or swap without one: you'll get an address to send to.
          </p>
        )}
        {/* As a dialog, the two families side by side. */}
        <div className="grid gap-5 sm:grid-cols-2 sm:gap-4">
          <FamilyGroup
            title="Solana"
            connected={wallet && account ? { name: wallet.name, icon: wallet.icon, address: account.address } : null}
            onDisconnect={() => void disconnectWallet()}
            ready={ready}
            found={solanaFound}
            known={SOLANA_WALLETS}
            busy={connecting}
            {...shared}
          />
          <FamilyGroup
            title="Ethereum & EVM chains"
            connected={evm ? { name: evm.wallet.name, icon: evm.wallet.icon ?? knownIcon(evm.wallet.name), address: evm.address } : null}
            onDisconnect={() => void disconnectEvmWallet()}
            ready={evmReady}
            found={evmFound}
            known={EVM_WALLETS}
            busy={evmConnecting}
            {...shared}
          />
        </div>
        <ComingSoon />
        <p className="text-center text-[12px] text-muted text-balance">Lune never sees your keys. Your wallet asks before anything is sent.</p>
      </div>
    </Sheet>
  );
}
