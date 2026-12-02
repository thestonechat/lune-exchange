/** Request plumbing: one error shape for every failure, request parsing, the client's IP and a per-client rate limit. */
import type { ApiErrorBody } from "@lune-exchange/shared/contracts/quote";
import type { z } from "zod";

export const STATUS = { invalid_request: 400, restricted: 403, not_found: 404, rate_limited: 429, unavailable: 503, internal: 500 } as const satisfies Record<
  ApiErrorBody["code"],
  number
>;

export class ApiFailure extends Error {
  constructor(
    readonly code: ApiErrorBody["code"],
    message: string,
    readonly field?: ApiErrorBody["field"],
  ) {
    super(message);
  }
}

/** What a failure answers. Unexpected errors are logged, never echoed. */
export function failureOf(error: unknown): { status: (typeof STATUS)[ApiErrorBody["code"]]; body: { error: ApiErrorBody } } {
  if (error instanceof ApiFailure) {
    return { status: STATUS[error.code], body: { error: { code: error.code, message: error.message, ...(error.field ? { field: error.field } : {}) } } };
  }
  console.error(error);
  return { status: 500, body: { error: { code: "internal", message: "Something went wrong on our side. Try again in a moment." } } };
}

export async function parseBody<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
  const body: unknown = await request.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiFailure("invalid_request", "This request is not valid.");
  return parsed.data;
}

export function parseQuery<S extends z.ZodType>(request: Request, schema: S): z.output<S> {
  const parsed = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw new ApiFailure("invalid_request", "This request is not valid.");
  return parsed.data;
}

/** The caller: the first address in the header our proxy sets (when there is one), else the socket's. */
export const clientIp = (headers: Headers, header: string | undefined, socket: string) => (header && headers.get(header)?.split(",")[0]?.trim()) || socket;

const windows = new Map<string, { start: number; count: number }>();
const WINDOW_MS = 60_000;

/**
 * At most `perMinute` calls of `bucket` per client per minute, per server instance. It protects our providers' quotas
 * from a runaway tab or script; it is not a security boundary (nothing here is worth stealing).
 */
export function rateLimit(client: string, bucket: string, perMinute: number, now = Date.now()) {
  const key = `${bucket}:${client}`;
  const current = windows.get(key);
  if (!current || now - current.start >= WINDOW_MS) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 10_000) for (const [k, w] of windows) if (now - w.start >= WINDOW_MS) windows.delete(k);
    return;
  }
  current.count += 1;
  if (current.count > perMinute) throw new ApiFailure("rate_limited", "Too many requests. Wait a moment and try again.");
}
