import type { Quote } from "@lune-exchange/shared/contracts/quote";
import { ArrowLeftRight, ChevronDown, Clock, TriangleAlert, Wallet } from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn, formatBps, formatEta, formatMoney, formatPct, formatQuantity, formatUsd } from "@/lib/format";
import { useTickNumber } from "@/lib/hooks";
import { costOf, formatRate, OTHER_COST, quoteRate } from "@/lib/quote-math";
import { Shimmer } from "../ui/button";

/** "1 SOL ≈ 71.45 USDC": tap to see it the other way round. The number ticks when a new quote lands. */
export function RateLine({ quote, className }: { quote: Quote; className?: string }) {
  const [inverted, setInverted] = useState(false);
  const { base, counter, rate } = quoteRate(quote, inverted);
  const shown = useTickNumber(rate);
  return (
    <button
      type="button"
      onClick={() => setInverted((v) => !v)}
      title="Show the rate the other way round"
      className={cn("group inline-flex min-w-0 items-center gap-1.5 rounded-lg tabular-nums transition-colors hover:text-ink", className)}
    >
      <span className="truncate">
        1 {base.symbol} ≈ {formatRate(shown, counter.symbol, formatQuantity)} {counter.symbol}
      </span>
      <ArrowLeftRight aria-hidden className="size-3.5 shrink-0 opacity-60 transition-transform duration-300 group-active:rotate-180" />
    </button>
  );
}

function Term({ label, value, strong = false }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <>
      <dt className={strong ? "text-ink" : "text-muted"}>{label}</dt>
      <dd className={cn("min-w-0 truncate text-right tabular-nums", strong && "font-medium")}>{value}</dd>
    </>
  );
}

/** What the swap costs, all of it, and what's left of it: our fee, the network's, and the rest. */
export function QuoteTerms({ quote }: { quote: Quote }) {
  const cost = costOf(quote);
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
      <Term label="You get at least" value={formatMoney(quote.minReceive)} />
      <Term label="Lune fee" value={`${formatBps(quote.feeBps)}${cost ? ` · ${formatUsd(cost.oursUsd)}` : ""}`} />
      {cost && cost.deliveryUsd > 0 && <Term label="Network fee" value={formatUsd(cost.deliveryUsd)} />}
      {cost && <Term label={OTHER_COST[quote.provider]} value={formatUsd(cost.otherUsd)} />}
      {cost && <Term strong label="All-in cost" value={`${formatUsd(cost.usd)} · ${formatPct(cost.pct)}`} />}
      <Term label="Arrives" value={`in ${formatEta(quote.etaSeconds)}`} />
    </dl>
  );
}

/**
 * Under the cards: the rate and the refresh ring, when it arrives, then the all-in cost, with the breakdown one tap away.
 * `missing` replaces it all with one plain sentence (no price for this pair, an amount too small).
 */
export function QuoteDetails({
  quote,
  loading,
  missing,
  ring,
  better,
}: {
  quote: Quote | undefined;
  loading: boolean;
  missing: string | null;
  ring: ReactNode;
  /** A better rate one step away (connecting a wallet), as a quiet note. */
  better: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (missing) {
    return (
      <p role="status" className="flex items-center justify-center gap-2 px-1 py-2 text-center text-[13px] text-muted text-pretty motion-safe:animate-rise">
        <TriangleAlert aria-hidden className="size-4 shrink-0 text-warn" />
        {missing}
      </p>
    );
  }
  if (!quote) {
    if (!loading) return null;
    return (
      // The rows' own heights, so the price lands without moving anything.
      <div aria-hidden className="px-1">
        <div className="flex min-h-9 items-center justify-between">
          <Shimmer className="h-4 w-40" />
          <Shimmer className="size-6 rounded-full" />
        </div>
        <div className="flex items-center justify-between py-1.5">
          <Shimmer className="h-4 w-28" />
          <Shimmer className="h-4 w-16" />
        </div>
        <div className="flex items-center justify-between py-1.5">
          <Shimmer className="h-4 w-20" />
          <Shimmer className="h-4 w-24" />
        </div>
      </div>
    );
  }
  const cost = costOf(quote);
  return (
    <div className="px-1 text-[13px] text-muted motion-safe:animate-rise">
      <div className="flex min-h-9 items-center gap-2">
        <RateLine quote={quote} className="mr-auto" />
        {ring}
      </div>
      <div className="flex items-center gap-1.5 py-1">
        <Clock aria-hidden className="size-3.5 shrink-0 text-accent" />
        <p className="min-w-0 truncate">
          Arrives in <span className="text-ink tabular-nums">{formatEta(quote.etaSeconds)}</span>
        </p>
      </div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded-lg px-1 py-1 text-left transition-colors hover:text-ink"
      >
        <span className="mr-auto">All-in cost</span>
        <span className="text-ink tabular-nums">{cost ? `${formatUsd(cost.usd)} · ${formatPct(cost.pct)}` : `${formatBps(quote.feeBps)} Lune fee`}</span>
        <ChevronDown aria-hidden className={cn("size-4 transition-transform duration-300", open && "rotate-180")} />
      </button>
      <div
        className={cn("grid transition-[grid-template-rows,opacity] duration-300 ease-out", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}
      >
        <div className="overflow-hidden">
          <div className="mt-1.5 mb-1 rounded-2xl border border-line bg-surface px-3.5 py-3 text-ink">
            <QuoteTerms quote={quote} />
            <p className="mt-3 border-t border-line pt-2.5 text-[12px] text-muted">Lune adds only its fee, with no spread or markup.</p>
          </div>
        </div>
      </div>
      {better && (
        <div className="mt-1 flex items-center gap-1.5 text-accent motion-safe:animate-rise">
          <Wallet aria-hidden className="size-3.5 shrink-0" />
          {better}
        </div>
      )}
    </div>
  );
}

/** Seconds until the price refreshes, as a ring that empties. Tap to refresh now; it spins while a new price loads. */
export function CountdownRing({
  secondsLeft,
  totalSeconds,
  refreshing,
  onRefresh,
}: {
  secondsLeft: number;
  totalSeconds: number;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const remaining = totalSeconds > 0 ? Math.min(1, secondsLeft / totalSeconds) : 0;
  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={refreshing}
      aria-label={refreshing ? "Getting a new price" : `New price in ${secondsLeft} seconds. Refresh now`}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 font-mono text-[11px] tabular-nums transition-colors hover:bg-surface-2 hover:text-ink"
    >
      <svg viewBox="0 0 20 20" className={cn("size-4 -rotate-90", refreshing && "motion-safe:animate-spin")} aria-hidden>
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="var(--color-line)" strokeWidth="2.5" />
        <circle
          cx="10"
          cy="10"
          r="7.5"
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth="2.5"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={refreshing ? "0.3 0.7" : "1"}
          strokeDashoffset={refreshing ? 0 : 1 - remaining}
          className="transition-[stroke-dashoffset] duration-1000 ease-linear"
        />
      </svg>
      {!refreshing && <span aria-hidden>{secondsLeft}s</span>}
    </button>
  );
}
