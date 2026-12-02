/**
 * The swaps started on this device, so they can be found again. Only here, in this browser: the server keeps no
 * orders. An entry is the swap's id (an order id, a wallet swap id, or a Jupiter swap's signature) and what it was.
 */
import { walletSwapHref } from "./route";

const KEY = "lune-exchange.orders";
const MAX = 12;

export type RecentOrder = {
  id: string;
  memo: string | null;
  send: string;
  receive: string;
  createdAt: number;
  /** What the user was shown just before: to tell them if the firm price came in worse. */
  seenReceive: string | null;
  /** A swap the user's wallet signed (id = its wallet swap id, or a Jupiter swap's signature). */
  wallet: boolean;
  /** A Jupiter swap followed by its signature: the last block it can land in. */
  until: number | null;
};

const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** One stored entry, checked by hand (it's our own data, but storage can hold anything): null if it doesn't fit. */
export function toRecent(value: unknown): RecentOrder | null {
  if (typeof value !== "object" || value === null) return null;
  const e = value as Partial<Record<keyof RecentOrder, unknown>>;
  if (!isString(e.id) || !isString(e.send) || !isString(e.receive) || !isNumber(e.createdAt)) return null;
  return {
    id: e.id,
    memo: isString(e.memo) ? e.memo : null,
    send: e.send,
    receive: e.receive,
    createdAt: e.createdAt,
    seenReceive: isString(e.seenReceive) ? e.seenReceive : null,
    // Entries from before wallet swap ids: a wallet swap was the one with a block height.
    wallet: typeof e.wallet === "boolean" ? e.wallet : isNumber(e.until),
    until: isNumber(e.until) ? e.until : null,
  };
}

export function readRecent(): RecentOrder[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? stored.map(toRecent).filter((e) => e !== null) : [];
  } catch {
    return [];
  }
}

export function rememberOrder(entry: RecentOrder) {
  try {
    const rest = readRecent().filter((e) => e.id !== entry.id);
    localStorage.setItem(KEY, JSON.stringify([entry, ...rest].slice(0, MAX)));
  } catch {
    // Private mode or full storage: the URL still finds the order.
  }
}

export const findRecent = (id: string) => readRecent().find((e) => e.id === id) ?? null;

/** Where an entry is followed: the order page, or the wallet swap page. */
export const recentHref = (e: Pick<RecentOrder, "id" | "memo" | "wallet" | "until">) =>
  e.wallet ? walletSwapHref(e.id, e.until) : `/?order=${encodeURIComponent(e.id)}${e.memo ? `&memo=${encodeURIComponent(e.memo)}` : ""}`;
