/**
 * Where a refund key's secret (base64url, from ./refund-key.ts) is kept: in the order's link, after `#rk=` (a fragment
 * never leaves the browser), and in this browser's storage, by order. Nowhere else: not in recent swaps, never in a
 * request. Also which claim was started for an order, to follow it after a reload. Storage can be missing or full: the
 * link still holds the key.
 */
const KEYS = "lune-exchange.refund-keys";
const CLAIMS = "lune-exchange.refund-claims";
const SENDS = "lune-exchange.refund-sends";
/** 32 bytes in unpadded base64url. */
const SECRET = /^[A-Za-z0-9_-]{43}$/;

export const keyFragment = (secret: string) => `#rk=${secret}`;

export function keyFromFragment(hash: string): string | null {
  const secret = new URLSearchParams(hash.replace(/^#/, "")).get("rk");
  return secret && SECRET.test(secret) ? secret : null;
}

function read(key: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

function write(key: string, id: string, value: string) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...read(key), [id]: value }));
  } catch {
    // Private mode or full storage: the order's link still holds the key.
  }
}

export function readRefundKey(orderId: string): string | null {
  const secret = read(KEYS)[orderId];
  return secret && SECRET.test(secret) ? secret : null;
}

export const storeRefundKey = (orderId: string, secret: string) => write(KEYS, orderId, secret);

/**
 * The keys this browser has for an order, the link's first. A key the link brings is saved when none is stored yet; a
 * stored one is never replaced (a link can be edited, so the claim uses whichever key matches the order).
 */
export function refundKeysFor(orderId: string, hash: string): string[] {
  const linked = keyFromFragment(hash);
  const stored = readRefundKey(orderId);
  if (linked && !stored) storeRefundKey(orderId, linked);
  return [...new Set([linked, stored].filter((secret) => secret !== null))];
}

/** The claim (its order id) started for a refunded order. */
export const findClaim = (orderId: string): string | null => read(CLAIMS)[orderId] ?? null;
export const rememberClaim = (orderId: string, claimId: string) => write(CLAIMS, orderId, claimId);

/** A refund sent on from an origin-chain refund key: its transaction, what it sent (base units), where, and when (ms). */
export type SentRefund = { hash: string; url: string; amount: string; to: string; at: number };

export function findSent(orderId: string): SentRefund | null {
  try {
    const sent: unknown = JSON.parse(read(SENDS)[orderId] ?? "null");
    if (typeof sent !== "object" || sent === null) return null;
    const { hash, url, amount, to, at } = sent as Record<string, unknown>;
    return typeof hash === "string" &&
      typeof url === "string" &&
      typeof amount === "string" &&
      /^\d+$/.test(amount) &&
      typeof to === "string" &&
      typeof at === "number"
      ? { hash, url, amount, to, at }
      : null;
  } catch {
    return null;
  }
}

export const rememberSent = (orderId: string, sent: SentRefund) => write(SENDS, orderId, JSON.stringify(sent));
