import type { Chain, Token } from "@lune-exchange/shared/contracts/tokens";
import { Check, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { cn, formatPrice } from "@/lib/format";
import { Shimmer } from "../ui/button";
import { Logo, TokenAvatar } from "../ui/token-avatar";

const matches = (t: Token, q: string) =>
  t.symbol.toLowerCase().includes(q) ||
  t.name.toLowerCase().includes(q) ||
  t.chain.name.toLowerCase().includes(q) ||
  (t.contract?.toLowerCase().startsWith(q) ?? false);

/**
 * The token sheet's body: search, the chains to narrow it, then one row per token with its chain and price. On phones
 * the chains are a row that scrolls sideways above the tokens; in the dialog, a list of their own beside them.
 */
export function TokenPicker({ tokens, selected, onPick }: { tokens: Token[] | undefined; selected: string | null; onPick: (assetId: string) => void }) {
  const [query, setQuery] = useState("");
  const [chain, setChain] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const chains = useMemo(() => {
    const seen = new Map<string, Chain>();
    for (const t of tokens ?? []) if (!seen.has(t.chain.id)) seen.set(t.chain.id, t.chain);
    return [...seen.values()];
  }, [tokens]);
  const rows = useMemo(() => (tokens ?? []).filter((t) => (!chain || t.chain.id === chain) && (!q || matches(t, q))), [tokens, chain, q]);

  return (
    <div className="flex flex-col gap-3 pb-4 sm:h-[min(560px,calc(85dvh-96px))] sm:pb-5">
      <label className="flex h-12 items-center gap-2.5 rounded-xl border border-line bg-surface-2 px-3.5 transition-colors focus-within:border-accent">
        <Search aria-hidden className="size-4 shrink-0 text-muted" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search token, chain or address"
          aria-label="Search tokens"
          autoComplete="off"
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-muted/70"
        />
      </label>

      <div className="flex min-h-0 flex-1 flex-col gap-3 sm:grid sm:grid-cols-[176px_minmax(0,1fr)] sm:gap-4">
        <fieldset
          aria-label="Chain"
          className="-mx-4 m-0 flex min-w-0 gap-1.5 border-0 pt-0 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-col sm:gap-0.5 sm:overflow-x-hidden sm:overflow-y-auto sm:overscroll-contain sm:border-r sm:border-line sm:px-0 sm:pr-3 [&::-webkit-scrollbar]:hidden"
        >
          <ChainChip label="All chains" active={chain === null} onClick={() => setChain(null)} />
          {chains.map((c) => (
            <ChainChip key={c.id} label={c.name} icon={c.icon} active={chain === c.id} onClick={() => setChain(chain === c.id ? null : c.id)} />
          ))}
        </fieldset>

        <div className="min-w-0 sm:min-h-0 sm:overflow-y-auto sm:overscroll-contain">
          {!tokens ? (
            <div aria-hidden className="space-y-2">
              {[0, 1, 2, 3].map((i) => (
                <Shimmer key={i} className="h-14 w-full rounded-2xl" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-[14px] text-muted">No tokens match “{query.trim()}”</p>
          ) : (
            <ul aria-label="Tokens" className="-mx-2 sm:mx-0">
              {rows.map((t) => (
                <li key={t.assetId}>
                  <TokenRow token={t} selected={t.assetId === selected} onPick={() => onPick(t.assetId)} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function ChainChip({ label, icon, active, onClick }: { label: string; icon?: string | null; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors sm:h-10 sm:w-full sm:rounded-xl sm:text-[14px]",
        icon !== undefined && "pl-1.5 sm:pl-2",
        active ? "border-accent-deep bg-accent-soft text-ink" : "border-line text-muted hover:text-ink sm:border-transparent sm:hover:bg-surface-2",
      )}
    >
      {icon !== undefined && <Logo src={icon} label={label} className="size-6 text-[10px]" />}
      {label}
    </button>
  );
}

function TokenRow({ token: t, selected, onPick }: { token: Token; selected: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-current={selected || undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition-[background-color,transform] duration-150 [content-visibility:auto] hover:bg-surface-2 active:scale-[0.98] motion-reduce:active:scale-100",
        selected && "bg-accent-soft/60",
      )}
    >
      <TokenAvatar token={t} size="lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">{t.symbol}</span>
        <span className="block truncate text-[12px] text-muted">{t.name === t.symbol ? t.chain.name : `${t.name} · ${t.chain.name}`}</span>
      </span>
      {t.priceUsd !== null && <span className="shrink-0 text-right text-[14px] text-muted tabular-nums">{formatPrice(t.priceUsd)}</span>}
      <Check aria-hidden className={cn("size-4 shrink-0 text-accent transition-opacity", selected ? "opacity-100" : "opacity-0")} />
    </button>
  );
}
