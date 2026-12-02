/**
 * The plumbing every provider shares: one JSON call to its API with a timeout and the shape we rely on checked, quotes
 * shared by identical requests for a few seconds, a request budget where the provider sets limits (./budget.ts), and a
 * health record that rests a provider that keeps failing.
 */
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import type { z } from "zod";
import { ApiFailure } from "../http";
import { type Budget, OverBudget, retryAfterMs } from "./budget";

const TIMEOUT_MS = 10_000;

type Call = {
  method?: "GET" | "POST";
  headers?: Record<string, string | undefined>;
  body?: unknown;
  timeoutMs?: number;
  /** What a 4xx (other than 429) means for this call; unset, the provider is treated as unavailable. */
  refuse?: (status: number, body: unknown) => ApiFailure;
  /** The endpoint group's request budget: over it, or after a 429, the call isn't sent (OverBudget). */
  budget?: Budget;
};

const unavailable = () => new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");

/** `name` is the provider as logs read it ("Relay"); the messages never name it. Keys go in `headers` and nowhere else. */
export async function upstream<S extends z.ZodType>(name: string, url: string, schema: S, call: Call = {}): Promise<z.output<S>> {
  const { method = call.body === undefined ? "GET" : "POST", body, timeoutMs = TIMEOUT_MS } = call;
  const headers: Record<string, string> = { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) };
  for (const [key, value] of Object.entries(call.headers ?? {})) if (value) headers[key] = value;
  if (call.budget && !call.budget.take()) throw new OverBudget();
  let response: Response;
  try {
    response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw unavailable();
  }
  const json: unknown = await response.json().catch(() => null);
  const path = new URL(url).pathname;
  if (response.status === 429 && call.budget) {
    call.budget.pause(retryAfterMs(response.headers.get("retry-after")));
    throw new OverBudget();
  }
  if (response.status === 429) throw new ApiFailure("unavailable", "Swaps are busy right now. Trying again…");
  if (response.status >= 400 && response.status < 500 && call.refuse) throw call.refuse(response.status, json);
  const parsed = schema.safeParse(json);
  if (!response.ok || !parsed.success) {
    console.error(`${name} ${path} answered ${response.status}${response.ok ? " with an unexpected shape" : ""}`);
    throw unavailable();
  }
  return parsed.data;
}

/** A refusal's own words, when the body carries them (`message`, `error`, `msg`…), for matching; never shown as is. */
export function saidIn(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const record = body as Record<string, unknown>;
  return ["message", "error", "msg", "errorCode", "code"].flatMap((k) => (typeof record[k] === "string" ? [record[k]] : [])).join(" ");
}

/**
 * Identical calls within `ttlMs` share one answer (in flight or settled): providers' keyless limits are low, and a
 * quote a few seconds old is still the price. A failure is not kept.
 */
export function sharedFor<T>(ttlMs: number) {
  const held = new Map<string, { at: number; value: Promise<T> }>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    const hit = held.get(key);
    if (hit && now - hit.at < ttlMs) return hit.value;
    for (const [k, entry] of held) if (now - entry.at >= ttlMs) held.delete(k);
    const value = load();
    held.set(key, { at: now, value });
    value.catch(() => {
      if (held.get(key)?.value === value) held.delete(key);
    });
    return value;
  };
}

/** Rejects after `ms` with an `unavailable` failure; the call itself goes on (a shared quote may still land). */
export function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(unavailable()), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** An amount's dollar value at the catalog's price, so both sides of a quote use one source and their gap is the cost. */
export const usdOf = (token: Token, amount: string) => (token.priceUsd === null ? null : (Number(amount) / 10 ** token.decimals) * token.priceUsd);
