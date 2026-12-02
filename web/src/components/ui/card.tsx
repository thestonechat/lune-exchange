import type { ComponentProps } from "react";
import { cn } from "@/lib/format";

const GLOW = { ok: "bg-ok/25", danger: "bg-danger/25", warn: "bg-warn/20", accent: "bg-accent/20" } as const;

/** The card surface. `glow` blends a soft blurred light into the top-right corner: status by ambience, not pills. */
export function Card({ glow, className, children, ...props }: ComponentProps<"div"> & { glow?: keyof typeof GLOW }) {
  return (
    <div
      className={cn(
        "rounded-card border bg-surface p-4 sm:p-5",
        glow === "danger" ? "border-danger/30" : "border-line",
        glow && "relative isolate overflow-hidden",
        className,
      )}
      {...props}
    >
      {glow && <span aria-hidden className={cn("pointer-events-none absolute -top-24 -right-20 -z-10 size-56 rounded-full blur-3xl", GLOW[glow])} />}
      {children}
    </div>
  );
}
