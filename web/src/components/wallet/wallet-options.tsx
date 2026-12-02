import { ArrowUpRight, Check, Copy, LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { cn, shortAddress } from "@/lib/format";
import { useCopy } from "@/lib/hooks";
import { pressable, Shimmer } from "../ui/button";
import { Logo } from "../ui/token-avatar";
import { COMING_SOON, type KnownWallet, notInstalled, type Page } from "./wallet-catalog";

/** A wallet in this browser, ready to connect. `key` is unique across families. */
export type FoundWallet = { key: string; name: string; icon: string | null; rdns: string | null; connect: () => Promise<unknown> };
export type Connected = { name: string; icon: string | null; address: string };

const ROW = "flex w-full items-center gap-3 rounded-2xl px-3 text-left";
const ICON_BUTTON = cn("inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-surface hover:text-ink", pressable);

/** A wallet's logo on its tile: its own icon fills it; a bare mark (no background of its own) sits inside. */
export function WalletLogo({ src, name, bare, className = "size-9" }: { src: string | null; name: string; bare?: boolean; className?: string }) {
  if (!src) return <Logo src={null} label={name} className={cn("rounded-xl", className)} />;
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl", bare && "bg-bg", className)}>
      <img src={src} alt="" className={bare ? "size-[64%] object-contain" : "size-full object-cover"} />
    </span>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 px-1 text-[13px] text-muted">{title}</h3>
      <div className="flex flex-col gap-1.5">{children}</div>
    </section>
  );
}

function ConnectedRow({ wallet, onDisconnect }: { wallet: Connected; onDisconnect: () => void }) {
  const { copied, copy } = useCopy();
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface-2 py-3 pr-2 pl-3.5">
      <WalletLogo src={wallet.icon} name={wallet.name} className="size-10" />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{wallet.name}</span>
        <span className="block font-mono text-[13px] text-muted">{shortAddress(wallet.address, 6)}</span>
      </span>
      <button type="button" onClick={() => copy(wallet.address)} aria-label="Copy address" className={ICON_BUTTON}>
        {copied ? <Check className="size-4 text-ok" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </button>
      <button type="button" onClick={onDisconnect} aria-label={`Disconnect ${wallet.name}`} className={ICON_BUTTON}>
        <LogOut className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/**
 * One chain family in the wallet sheet: its connected wallet (copy, disconnect), or the wallets in this browser to
 * connect, then the known ones that aren't: an install link, or on a phone with no wallet, a link that opens this page
 * in the wallet's app.
 */
export function FamilyGroup({
  title,
  connected,
  onDisconnect,
  ready,
  found,
  known,
  page,
  openInApp,
  busy,
  failed,
  onConnect,
}: {
  title: string;
  connected: Connected | null;
  onDisconnect: () => void;
  ready: boolean;
  found: FoundWallet[];
  known: readonly KnownWallet[];
  page: Page | null;
  openInApp: boolean;
  busy: boolean;
  failed: string | null;
  onConnect: (wallet: FoundWallet) => void;
}) {
  if (connected)
    return (
      <Group title={title}>
        <ConnectedRow wallet={connected} onDisconnect={onDisconnect} />
      </Group>
    );
  return (
    <Group title={title}>
      {!ready ? (
        <Shimmer className="h-14 w-full rounded-2xl" />
      ) : (
        found.map((w) => (
          <button
            key={w.key}
            type="button"
            disabled={busy}
            onClick={() => onConnect(w)}
            className={cn(ROW, "min-h-14 border border-line bg-surface-2 py-2.5 transition-colors hover:border-accent-deep disabled:opacity-60")}
          >
            <WalletLogo src={w.icon} name={w.name} />
            <span className="flex-1 text-[15px] font-medium">{w.name}</span>
            {failed === w.key && <span className="text-[13px] text-muted">Not connected</span>}
          </button>
        ))
      )}
      {notInstalled(known, found).map((w) => {
        const app = openInApp && page && w.open ? w.open(page) : null;
        return (
          <a
            key={w.name}
            href={app ?? w.install}
            {...(app ? {} : { target: "_blank", rel: "noreferrer noopener" })}
            className={cn(ROW, "min-h-12 py-2 transition-colors hover:bg-surface-2")}
          >
            <WalletLogo src={w.icon} name={w.name} bare={w.bare} className="size-8" />
            <span className="flex-1 text-[15px] font-medium">{w.name}</span>
            <span className="inline-flex items-center gap-1 text-[13px] text-muted">
              {app ? "Open in app" : "Install"}
              <ArrowUpRight aria-hidden className="size-3.5" />
            </span>
          </a>
        );
      })}
    </Group>
  );
}

/** What's next, shown quietly: nothing to press. */
export function ComingSoon() {
  return (
    <Group title="Coming soon">
      <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {COMING_SOON.map((item) => (
          <li key={item.name} className="flex items-center gap-2.5 rounded-2xl border border-line px-3 py-2.5 opacity-60 first:col-span-2">
            <span aria-hidden className="flex shrink-0">
              {item.icons.map((icon, i) => (
                <img key={icon} src={icon} alt="" className={cn("size-7 rounded-lg bg-bg object-cover ring-2 ring-surface", i > 0 && "-ml-2.5")} />
              ))}
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] leading-tight font-medium">{item.name}</span>
              <span className="block text-[12px] leading-snug text-muted">{item.note}</span>
            </span>
          </li>
        ))}
      </ul>
    </Group>
  );
}
