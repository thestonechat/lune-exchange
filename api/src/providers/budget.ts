/**
 * A provider's request budget: a token bucket per group of its endpoints, server-wide, sized a little under the limits
 * the provider gives our key. A call over budget isn't sent: the provider is left out of that answer (the others still
 * answer), and nothing retries. A 429 empties the bucket for as long as the provider's `Retry-After` asks.
 */
import { ApiFailure } from "../http";

const MINUTE_MS = 60_000;
/** A 429 without a usable `Retry-After` rests the group this long; a stated one is kept within these bounds. */
const DEFAULT_PAUSE_MS = MINUTE_MS;
const MIN_PAUSE_MS = 1_000;
const MAX_PAUSE_MS = 10 * MINUTE_MS;

/** A call not sent because its budget is spent: not an outage (health doesn't count it), not the user's mistake. */
export class OverBudget extends ApiFailure {
  constructor() {
    super("unavailable", "Swaps are busy right now. Try again in a moment.");
  }
}

export type Budget = {
  /** Takes one call from the budget: false when it's spent (or paused), and the skip is counted. */
  take(now?: number): boolean;
  /** Spends the budget and holds it for `ms` (a 429's `Retry-After`). */
  pause(ms: number, now?: number): void;
};

/**
 * `perMinute` calls a minute, refilled evenly, up to a minute's worth at once. Skips are logged at most once a minute
 * with how many there were, so we know when to ask the provider for higher limits.
 */
export function budget(label: string, perMinute: number): Budget {
  let tokens = perMinute;
  let at: number | null = null;
  let pausedUntil = 0;
  let skipped = 0;
  let notedAt = Number.NEGATIVE_INFINITY;
  const refill = (now: number) => {
    tokens = Math.min(perMinute, tokens + ((now - (at ?? now)) * perMinute) / MINUTE_MS);
    at = now;
  };
  return {
    take(now = Date.now()) {
      refill(now);
      if (now >= pausedUntil && tokens >= 1) {
        tokens -= 1;
        return true;
      }
      skipped += 1;
      if (now - notedAt >= MINUTE_MS) {
        console.warn(`${label}: request budget spent, ${skipped} call(s) skipped since the last note`);
        notedAt = now;
        skipped = 0;
      }
      return false;
    },
    pause(ms, now = Date.now()) {
      refill(now);
      tokens = 0;
      pausedUntil = Math.max(pausedUntil, now + ms);
    },
  };
}

/** How long a 429 asks us to wait: `Retry-After` in seconds or as a date, else a minute. */
export function retryAfterMs(header: string | null, now = Date.now()): number {
  const value = header?.trim() ?? "";
  const ms = /^\d+(\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(MAX_PAUSE_MS, Math.max(MIN_PAUSE_MS, ms)) : DEFAULT_PAUSE_MS;
}
