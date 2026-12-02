import { useId } from "react";
import { cn } from "@/lib/format";

/** The Lune orbit mark in currentColor. `tight` hugs the drawing (to sit next to type); `animate` swings the orbit in once. */
export function OrbitMark({
  className,
  moonClassName,
  animate = false,
  tight = false,
}: {
  className?: string;
  moonClassName?: string;
  animate?: boolean;
  tight?: boolean;
}) {
  // Unique per instance, so two marks on a page never share a clipPath.
  const clip = useId();
  return (
    <svg viewBox={tight ? "12 28 78 44" : "0 0 100 100"} overflow="visible" className={cn(animate && "motion-safe:animate-orbit-in", className)} aria-hidden>
      <defs>
        <clipPath id={clip}>
          <rect x="0" y="50" width="100" height="50" />
        </clipPath>
      </defs>
      <g transform="rotate(-22 50 50)">
        <ellipse cx="50" cy="50" rx="36" ry="13" fill="none" stroke="currentColor" strokeWidth="3" opacity=".55" />
      </g>
      <circle cx="50" cy="50" r="17" fill="currentColor" />
      <g transform="rotate(-22 50 50)">
        <ellipse cx="50" cy="50" rx="36" ry="13" fill="none" stroke="currentColor" strokeWidth="3" clipPath={`url(#${clip})`} />
        <circle cx="84" cy="55" r="5" fill="currentColor" className={moonClassName} />
      </g>
    </svg>
  );
}

/** Mark + "lune." wordmark + a quiet "Exchange", sized by the font size given (`text-[28px]`). */
export function Lockup({ className }: { className?: string }) {
  return (
    <span role="img" aria-label="Lune Exchange" className={cn("inline-flex items-center gap-[0.26em] leading-none text-ink", className)}>
      <OrbitMark tight animate moonClassName="fill-ink" className="h-[0.55em] w-[0.975em] shrink-0 translate-y-[0.08em] text-accent" />
      <span className="-translate-y-[0.02em] font-display italic tracking-[-0.02em]">
        lune<span className="text-accent">.</span>
      </span>
      <span className="ml-[0.1em] translate-y-[0.06em] font-sans text-[0.5em] font-medium tracking-normal text-muted">Exchange</span>
    </span>
  );
}
