import { Wallet } from "lucide-react";
import { cn, shortAddress } from "@/lib/format";
import { pressable } from "../ui/button";
import { Logo } from "../ui/token-avatar";
import { useWallet } from "./wallet-store";

/**
 * The header's wallet chip: "Connect", or the connected wallets. With both a Solana and an EVM wallet, both logos, and
 * the address of the one that can send the swap on screen.
 */
export function WalletButton({ className }: { className?: string }) {
  const { wallet, account, evm, focus, setSheet } = useWallet();
  const solana = wallet && account ? { name: wallet.name, icon: wallet.icon, address: account.address } : null;
  const ethereum = evm ? { name: evm.wallet.name, icon: evm.wallet.icon, address: evm.address } : null;
  const connected = (focus === "evm" ? [ethereum, solana] : [solana, ethereum]).filter((w) => w !== null);
  const [first] = connected;
  return (
    <button
      type="button"
      onClick={() => setSheet(true)}
      className={cn(
        "inline-flex h-10 items-center gap-2 rounded-full border border-line bg-surface-2 px-3.5 text-[14px] font-medium hover:border-accent-deep",
        first && "pl-1.5",
        pressable,
        className,
      )}
    >
      {first ? (
        <>
          <span className="flex">
            {connected.map((w, i) => (
              <Logo key={w.address} src={w.icon} label={w.name} className={cn("size-7 rounded-full", i === 0 ? "z-1 ring-2 ring-surface-2" : "-ml-2.5")} />
            ))}
          </span>
          <span className="font-mono text-[13px]">{shortAddress(first.address)}</span>
        </>
      ) : (
        <>
          <Wallet aria-hidden className="size-4" />
          Connect
        </>
      )}
    </button>
  );
}
