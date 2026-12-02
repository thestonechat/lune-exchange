import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/format";

/** The iOS sheet curve: a quick start that settles softly (transform and opacity only; instant with reduced motion). */
const SETTLE = "duration-[420ms] ease-[cubic-bezier(0.32,0.72,0,1)]";
const LEAVE = "duration-[220ms] ease-in";

/**
 * A bottom sheet on phones, a centered dialog from `sm` up. Scrim, Escape to close, focus returns where it was, the
 * page doesn't scroll behind it. Mounted the first time it opens, then kept (closed, it is hidden and inert); its
 * content starts afresh each time it opens.
 */
export function Sheet({
  open,
  onClose,
  title,
  wide,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** As a dialog, room for two panes side by side. */
  wide?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const [opens, setOpens] = useState(open ? 1 : 0);
  const [wasOpen, setWasOpen] = useState(open);
  const [shown, setShown] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpens(opens + 1);
  }

  useEffect(() => {
    closeRef.current = onClose;
  });

  // Mounted in the closed pose, then moved to the open one before the first paint, so the move is a transition.
  useLayoutEffect(() => {
    if (open) panel.current?.getBoundingClientRect();
    setShown(open);
  }, [open]);

  // Once it's in sight (focus can't land in a hidden or inert panel).
  useEffect(() => {
    if (!shown) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus({ preventScroll: true });
    };
  }, [shown]);

  if (opens === 0) return null;
  return createPortal(
    // `visibility` waits out the closing transition, then takes the sheet out of sight and out of the tab order.
    <div
      inert={!shown}
      className={cn(
        "fixed inset-0 z-50 flex items-end justify-center transition-[visibility] sm:items-center sm:p-6",
        shown ? "visible" : "invisible duration-[220ms]",
      )}
    >
      <div
        aria-hidden
        className={cn("absolute inset-0 bg-bg/75 backdrop-blur-sm transition-opacity", shown ? `opacity-100 ${SETTLE}` : `opacity-0 ${LEAVE}`)}
        onClick={onClose}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-[88dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-[28px] border border-b-0 border-line bg-surface outline-none transition-[translate,opacity] sm:max-h-[min(720px,85dvh)] sm:rounded-[28px] sm:border-b",
          wide && "sm:max-w-[720px]",
          shown ? `translate-y-0 opacity-100 ${SETTLE}` : `translate-y-full sm:translate-y-6 sm:opacity-0 ${LEAVE}`,
        )}
      >
        <div className="shrink-0 px-gutter pt-3">
          <div aria-hidden className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-line sm:hidden" />
          <div className="mb-3 flex items-center justify-between gap-3 sm:pt-2">
            <h2 id={titleId} className="font-display text-[26px] leading-tight">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-2 inline-flex size-11 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
        </div>
        <div key={opens} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-gutter pb-safe">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
