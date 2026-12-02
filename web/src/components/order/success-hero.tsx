import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { Check } from "lucide-react";
import { TokenAvatar } from "../ui/token-avatar";

/** What moved, as two marks: `from` sits back-left, `to` springs out of it to the front and lands with a check. */
export function SuccessHero({ from, to }: { from: Token; to: Token }) {
  return (
    <div aria-hidden className="relative isolate h-[100px] w-[116px] shrink-0">
      <span className="pointer-events-none absolute -inset-12 -z-10 animate-reveal rounded-full bg-ok/12 blur-3xl [animation-delay:300ms]" />
      <span className="absolute top-0 left-0 size-14 animate-pop">
        <TokenAvatar token={from} size="xl" badge={false} />
      </span>
      <span className="absolute right-0 bottom-0 size-[78px] animate-land rounded-full ring-4 ring-bg [animation-delay:120ms]">
        <TokenAvatar token={to} size="xl" badge={false} />
        <span className="absolute -right-1 -bottom-1 inline-flex size-7 animate-pop items-center justify-center rounded-full bg-ok text-bg ring-[3px] ring-bg [animation-delay:520ms]">
          <Check strokeWidth={3.5} className="size-4" />
        </span>
      </span>
    </div>
  );
}
