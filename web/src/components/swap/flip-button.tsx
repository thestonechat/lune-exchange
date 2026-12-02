import { ArrowDownUp } from "lucide-react";
import { cn } from "@/lib/format";
import { haptic } from "@/lib/hooks";

/** The round button between the two cards: half a turn per flip, in a ring of the page background so it looks cut out. */
export function FlipButton({ turns, onFlip, disabled }: { turns: number; onFlip: () => void; disabled?: boolean }) {
  return (
    <div className="relative z-10 -my-5 flex justify-center">
      <button
        type="button"
        onClick={() => {
          haptic();
          onFlip();
        }}
        disabled={disabled}
        aria-label="Switch tokens"
        className={cn(
          "inline-flex size-10 items-center justify-center rounded-full border border-line bg-surface-2 text-ink ring-4 ring-bg transition-[border-color,transform] duration-150 hover:border-accent-deep active:scale-90 disabled:text-muted motion-reduce:active:scale-100",
        )}
      >
        <ArrowDownUp
          aria-hidden
          className="size-[18px] transition-transform duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
          style={{ transform: `rotate(${turns * 180}deg)` }}
        />
      </button>
    </div>
  );
}
