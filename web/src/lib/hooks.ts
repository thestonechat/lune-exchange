import { useCallback, useEffect, useRef, useState } from "react";

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A short tap of the Taptic engine where the browser exposes it (Android Chrome); a no-op elsewhere. */
export function haptic(pattern: number | number[] = 8) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(pattern);
}

/** Animates toward `value` (ease-out) whenever it changes: amounts tick instead of jumping. Never sticks at NaN. */
export function useTickNumber(value: number, durationMs = 520): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value || !Number.isFinite(start) || !Number.isFinite(value) || reducedMotion()) {
      from.current = value;
      setShown(value);
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - began) / durationMs);
      const next = start + (value - start) * (1 - (1 - t) ** 3);
      from.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, durationMs]);
  return shown;
}

/** Whole seconds until `deadline` (never negative), ticking every second; null without one. */
export function useSecondsLeft(deadline: string | null): number | null {
  const left = useCallback(() => (deadline ? Math.max(0, Math.ceil((Date.parse(deadline) - Date.now()) / 1000)) : null), [deadline]);
  const [seconds, setSeconds] = useState(left);
  useEffect(() => {
    setSeconds(left());
    if (!deadline) return;
    const timer = setInterval(() => setSeconds(left()), 1000);
    return () => clearInterval(timer);
  }, [deadline, left]);
  return seconds;
}

/** `value`, once it has stopped changing for `ms` (quotes wait for the user to finish typing). */
export function useDebounced<T>(value: T, ms = 350): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Copy to the clipboard with a haptic tick; `copied` names what was copied last, briefly, so its button morphs into a check. */
export function useCopy(resetMs = 1600) {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(
    async (text: string, what = text) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return false;
      }
      haptic(10);
      setCopied(what);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(null), resetMs);
      return true;
    },
    [resetMs],
  );
  return { copied, copy };
}

/** A mouse or trackpad: autofocus helps there, while on a phone it only parks focus in a field nobody tapped. */
export const isFinePointer = () => typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;

/** The current time, updated every `ms`. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}
