import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { ArrowDownUp, ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import type { AmountUnit } from "@/lib/amount";
import { cn, formatQuantity, formatUsd, toNumber } from "@/lib/format";
import { isFinePointer, useTickNumber } from "@/lib/hooks";
import { pressable, Shimmer } from "../ui/button";
import { TokenAvatar } from "../ui/token-avatar";

/** One side of the swap: what you send (typed) or what you receive (quoted), with its token and dollar value. */
export function SwapCard({
  label,
  token,
  onPickToken,
  below,
  danger = false,
  enter,
  children,
}: {
  label: string;
  token: Token | null;
  onPickToken: () => void;
  /** The line under the amount: its dollar value, or the unit toggle. */
  below: ReactNode;
  danger?: boolean;
  /** Entrance after a flip: the sides rise / drop into place. Change `key` to replay. */
  enter?: "rise" | "drop";
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "rounded-[20px] border bg-surface px-4 pt-3.5 pb-3.5 transition-colors duration-200",
        danger ? "border-danger/55 motion-safe:animate-shake" : "border-line focus-within:border-accent-deep",
      )}
    >
      <p className="text-[13px] text-muted">{label}</p>
      <div className={cn("mt-2 flex items-center gap-3", enter === "rise" && "motion-safe:animate-rise", enter === "drop" && "motion-safe:animate-drop")}>
        <div className="min-w-0 flex-1">{children}</div>
        <TokenButton token={token} onClick={onPickToken} />
      </div>
      <div className="mt-1 flex h-6 items-center text-[13px] text-muted tabular-nums">{below}</div>
    </section>
  );
}

function TokenButton({ token, onClick }: { token: Token | null; onClick: () => void }) {
  if (!token) return <Shimmer className="h-12 w-32 shrink-0 rounded-full" />;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${token.symbol} on ${token.chain.name}, change token`}
      className={cn(
        "inline-flex h-12 shrink-0 items-center gap-2.5 rounded-full border border-line bg-surface-2 pr-3 pl-1.5 transition-colors hover:border-accent-deep",
        pressable,
      )}
    >
      <TokenAvatar token={token} size="md" ring="ring-surface-2" />
      <span className="flex min-w-0 flex-col items-start leading-tight">
        <span className="max-w-[6.5rem] truncate text-[15px] font-medium">{token.symbol}</span>
        <span className="max-w-[6.5rem] truncate text-[11px] text-muted">{token.chain.name}</span>
      </span>
      <ChevronDown aria-hidden className="size-4 text-muted" />
    </button>
  );
}

const amountSize = (length: number) => (length > 12 ? "text-[28px]" : length > 9 ? "text-[34px]" : "text-[44px]");
const AMOUNT = "w-full bg-transparent font-display leading-none tracking-[-0.01em] tabular-nums outline-none";

/** The typed amount: a native decimal field (the phone's number pad), big and serif, shrinking as it grows. */
export function AmountInput({
  value,
  onChange,
  unit,
  danger = false,
}: {
  value: string;
  onChange: (text: string) => void;
  unit: AmountUnit;
  danger?: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isFinePointer()) field.current?.focus({ preventScroll: true });
    // "Start a swap" (any link to #swap): the page glides to the form and the amount is ready to type. After the jump
    // itself, which would otherwise take the focus back to the page.
    const onStart = (event: MouseEvent) => {
      const plain = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
      if (plain && event.target instanceof Element && event.target.closest('a[href="#swap"]'))
        requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    };
    document.addEventListener("click", onStart);
    return () => document.removeEventListener("click", onStart);
  }, []);
  return (
    <div className={cn("flex h-12 items-center", amountSize(value.length + (unit === "usd" ? 1 : 0)))}>
      {unit === "usd" && <span className={cn("font-display leading-none", value ? "text-ink" : "text-muted/50")}>$</span>}
      <input
        ref={field}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
        placeholder="0"
        aria-label={unit === "usd" ? "Amount to send, in dollars" : "Amount to send"}
        aria-invalid={danger || undefined}
        className={cn(AMOUNT, "h-full placeholder:text-muted/50", danger ? "text-danger" : "text-ink")}
      />
    </div>
  );
}

/** The quoted amount: read-only, a shimmer until the first price, then it ticks to each new quote. */
export function QuotedAmount({ amount, token, loading, stale }: { amount: string | null; token: Token | null; loading: boolean; stale: boolean }) {
  const value = useTickNumber(amount === null || !token ? 0 : toNumber(amount, token.decimals));
  if (loading && amount === null) return <Shimmer className="my-1.5 h-9 w-40 rounded-xl" />;
  const symbol = token?.symbol ?? "";
  const text = amount === null ? "0" : formatQuantity(value, symbol);
  return (
    <output
      className={cn(
        AMOUNT,
        "flex h-12 items-center truncate transition-opacity duration-300",
        amountSize(text.length),
        amount === null ? "text-muted/50" : "text-ink",
        stale && "opacity-45",
      )}
    >
      <span aria-hidden>{text}</span>
      <span aria-live="polite" className="sr-only">
        {amount === null || stale || !token ? "" : `${formatQuantity(toNumber(amount, token.decimals), symbol)} ${symbol}`}
      </span>
    </output>
  );
}

/** Under the typed amount: its other unit, tap to type in that one instead (dollars ↔ tokens). */
export function UnitToggle({ unit, token, amount, onToggle }: { unit: AmountUnit; token: Token | null; amount: bigint | null; onToggle: () => void }) {
  if (!token?.priceUsd) return null;
  const other =
    amount === null
      ? null
      : unit === "usd"
        ? `${formatQuantity(toNumber(amount, token.decimals), token.symbol)} ${token.symbol}`
        : formatUsd(toNumber(amount, token.decimals) * token.priceUsd);
  return (
    <button
      type="button"
      onClick={onToggle}
      className="-ml-1 inline-flex h-7 items-center gap-1.5 rounded-lg px-1 transition-colors hover:text-ink"
      title={unit === "usd" ? `Type in ${token.symbol}` : "Type in dollars"}
    >
      <span>{other ?? (unit === "usd" ? `0 ${token.symbol}` : "$0.00")}</span>
      <ArrowDownUp aria-hidden className="size-3.5 opacity-60" />
      <span className="sr-only">{unit === "usd" ? `Type in ${token.symbol}` : "Type in dollars"}</span>
    </button>
  );
}

/** A dollar value that ticks toward its new value; nothing without a finite one (never "$NaN"). */
export function TickUsd({ value, className }: { value: number | null; className?: string }) {
  const usd = value !== null && Number.isFinite(value) ? value : null;
  const shown = useTickNumber(usd ?? 0);
  return usd === null ? null : <span className={cn("tabular-nums", className)}>{formatUsd(shown)}</span>;
}
