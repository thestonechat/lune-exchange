import { CHAINS } from "@lune-exchange/shared/chains";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { useState } from "react";
import { cn } from "@/lib/format";

/** A round logo with an initial as fallback (an image that fails or doesn't exist). */
export function Logo({ src, label, className }: { src: string | null; label: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed)
    return (
      <img
        src={src}
        alt=""
        aria-hidden
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn("shrink-0 rounded-full bg-surface-2 object-cover", className)}
      />
    );
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono font-medium text-accent", className)}
    >
      {label.replace(/^\$/, "").charAt(0).toUpperCase()}
    </span>
  );
}

const SIZE = {
  sm: { box: "size-7", text: "text-[12px]", badge: "size-3.5 -right-0.5 -bottom-0.5 ring-2" },
  md: { box: "size-9", text: "text-[13px]", badge: "size-4 -right-0.5 -bottom-0.5 ring-2" },
  lg: { box: "size-11", text: "text-[15px]", badge: "size-[18px] -right-0.5 -bottom-0.5 ring-[2.5px]" },
  xl: { box: "size-full", text: "text-[26px]", badge: "size-[34%] right-0 bottom-0 ring-[3px]" },
} as const;

/** A token's logo with its chain's logo as a small badge: USDC on Base reads differently from USDC on Solana. */
export function TokenAvatar({
  token,
  size = "md",
  badge = true,
  ring = "ring-surface",
}: {
  token: Token;
  size?: keyof typeof SIZE;
  badge?: boolean;
  ring?: string;
}) {
  const s = SIZE[size];
  // The chain's own coin needs no badge (BTC on Bitcoin); ETH on Base does.
  const home = token.contract === null && CHAINS[token.chain.id]?.coin === token.symbol;
  return (
    <span className={cn("relative inline-flex shrink-0", s.box)}>
      <Logo key={token.assetId} src={token.icon} label={token.symbol} className={cn("size-full", s.text)} />
      {badge && !home && (
        <span className={cn("absolute rounded-full", s.badge, ring)}>
          <Logo src={token.chain.icon} label={token.chain.name} className="size-full text-[8px]" />
        </span>
      )}
    </span>
  );
}
