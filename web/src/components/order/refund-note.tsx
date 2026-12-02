import { RotateCw, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Shimmer } from "../ui/button";
import { Card } from "../ui/card";
import { ExplorerLink } from "./outcome-views";

/** One refund state in a sentence: a card (with a soft glow when it needs attention), an action, the way out. */
export function Note({
  title,
  glow,
  icon,
  children,
  action,
  explorer,
  onNew,
}: {
  title: string;
  glow?: "warn" | "accent";
  icon?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  explorer?: { href: string; label?: string };
  onNew?: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Card glow={glow} role="status" className="motion-safe:animate-rise">
        <p className="flex items-center gap-2.5 text-[16px] font-medium">
          {icon ?? <Undo2 aria-hidden className="size-4 text-warn" />}
          {title}
        </p>
        <p className="mt-1 text-[14px] leading-snug text-muted text-pretty">{children}</p>
        {action && <div className="mt-4">{action}</div>}
      </Card>
      {(explorer || onNew) && (
        <div className="flex flex-col items-center gap-2">
          {explorer && <ExplorerLink href={explorer.href} label={explorer.label} />}
          {onNew && (
            <Button block onClick={onNew}>
              Start a new swap
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function Retry({ onClick }: { onClick: () => void }) {
  return (
    <Button block variant="secondary" onClick={onClick}>
      <RotateCw aria-hidden />
      Try again
    </Button>
  );
}

/** While a refund is being looked up. */
export function RefundSkeleton() {
  return (
    <Card aria-busy className="flex flex-col gap-3">
      <Shimmer className="h-5 w-48" />
      <Shimmer className="h-4 w-64 max-w-full" />
      <Shimmer className="mt-2 h-12 w-full rounded-2xl" />
    </Card>
  );
}
