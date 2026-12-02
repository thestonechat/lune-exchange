import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/format";
import { useCopy } from "@/lib/hooks";
import { pressable } from "../ui/button";

/** A value to copy exactly (an address, an amount, a memo): label above, the value in mono, a copy button that turns into a check. */
export function CopyRow({ label, value, display, className }: { label: string; value: string; display?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] text-muted">{label}</p>
        <p className="font-mono text-[14px] leading-snug break-all text-ink">{display ?? value}</p>
      </div>
      <CopyButton label={label} value={value} />
    </div>
  );
}

/** Copies `value`; "Copy" turns into a check and "Copied" for a moment. `label` names it for screen readers. */
export function CopyButton({ label, value }: { label: string; value: string }) {
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      onClick={() => copy(value)}
      aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}
      className={cn(
        "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-2 px-3 text-[13px] font-medium transition-colors hover:border-accent-deep",
        pressable,
      )}
    >
      {copied ? <Check className="size-4 text-ok" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * An address in four-character groups, so it can be compared at a glance: lines break only between groups, six to a
 * line at most, so a 42–44 character address sits in two even lines.
 */
export const grouped = (address: string) => <span className="inline-block max-w-[29ch] break-normal">{(address.match(/.{1,4}/g) ?? [address]).join(" ")}</span>;
