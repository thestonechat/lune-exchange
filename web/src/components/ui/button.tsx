import type { ComponentProps } from "react";
import { cn } from "@/lib/format";

/** Tap feedback for anything pressable: a quick scale-down (transform only). */
export const pressable = "transition-transform duration-150 ease-out active:scale-[0.96] motion-reduce:active:scale-100";

const VARIANT = {
  primary: "bg-ink text-bg hover:opacity-90",
  accent: "bg-accent text-bg hover:bg-accent-strong",
  secondary: "border border-line bg-surface-2 text-ink hover:border-accent-deep",
  ghost: "text-accent hover:bg-accent-soft",
} as const;
const SIZE = {
  sm: "h-9 gap-1.5 rounded-xl px-3 text-[13px]",
  md: "h-11 gap-2 rounded-[14px] px-4 text-[15px]",
  lg: "h-14 gap-2.5 rounded-2xl px-6 text-base",
} as const;

export function Button({
  variant = "primary",
  size = "lg",
  block,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof VARIANT; size?: keyof typeof SIZE; block?: boolean }) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex select-none items-center justify-center font-medium whitespace-nowrap transition-[opacity,background-color,border-color,transform] duration-150 active:scale-[0.98] disabled:opacity-45 disabled:active:scale-100 [&_svg]:size-[1.1em]",
        VARIANT[variant],
        SIZE[size],
        block && "w-full",
        className,
      )}
      {...props}
    />
  );
}

/** Loading placeholder: a soft light sweeps across (transform only). */
export function Shimmer({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("relative block overflow-hidden rounded-lg bg-surface-2", className)}>
      <span className="absolute inset-0 animate-sweep bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--color-line)_70%,transparent),transparent)]" />
    </span>
  );
}
