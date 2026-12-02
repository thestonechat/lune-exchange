/**
 * Which providers to ask. One that failed 3 times within 5 minutes (down, timing out, answering nonsense) rests for 2
 * minutes, so a broken provider doesn't slow every quote. A refusal for one pair (no route, amount too small) is an
 * answer, not a failure. Per server instance, in memory.
 */
import type { ProviderId } from "@lune-exchange/shared/contracts/quote";
import { ApiFailure } from "../http";
import { OverBudget } from "./budget";

const WINDOW_MS = 5 * 60_000;
const FAILURES = 3;
const REST_MS = 2 * 60_000;

const failures = new Map<ProviderId, number[]>();
const resting = new Map<ProviderId, number>();

export const isHealthy = (id: ProviderId, now = Date.now()) => (resting.get(id) ?? 0) <= now;

/** Whether an error says the provider is unwell (as opposed to refusing this one request). */
export const isOutage = (error: unknown) =>
  !(error instanceof OverBudget) && (!(error instanceof ApiFailure) || !["not_found", "invalid_request", "restricted"].includes(error.code));

export function recordFailure(id: ProviderId, now = Date.now()) {
  const recent = [...(failures.get(id) ?? []), now].filter((at) => now - at < WINDOW_MS);
  if (recent.length >= FAILURES) {
    resting.set(id, now + REST_MS);
    failures.set(id, []);
    console.warn(`${id} failed ${FAILURES} times in ${WINDOW_MS / 60_000} minutes: resting it for ${REST_MS / 60_000} minutes`);
  } else failures.set(id, recent);
}

/** Forgets everything (tests). */
export function resetHealth() {
  failures.clear();
  resting.clear();
}
