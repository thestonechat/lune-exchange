import { beforeEach, describe, expect, test } from "bun:test";
import { findClaim, findSent, keyFragment, keyFromFragment, readRefundKey, refundKeysFor, rememberClaim, rememberSent, storeRefundKey } from "./refund-link";

const KEY_A = "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A";
const KEY_B = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  } as Storage;
});

describe("the link's fragment", () => {
  test("round-trips a key", () => {
    expect(keyFragment(KEY_A)).toBe(`#rk=${KEY_A}`);
    expect(keyFromFragment(keyFragment(KEY_A))).toBe(KEY_A);
    expect(keyFromFragment(`#x=1&rk=${KEY_A}`)).toBe(KEY_A);
  });

  test("ignores anything that isn't a 32-byte key, and section anchors", () => {
    for (const hash of ["", "#", "#faq", "#rk=", "#rk=short", `#rk=${KEY_A}A`, `#rk=${KEY_A.slice(0, -1)}+`, `#rk=${KEY_A.slice(0, -1)}=`])
      expect(keyFromFragment(hash)).toBeNull();
  });
});

describe("stored keys", () => {
  test("by order; only well-formed ones come back", () => {
    storeRefundKey("dep1", KEY_A);
    storeRefundKey("dep2", "junk");
    expect(readRefundKey("dep1")).toBe(KEY_A);
    expect(readRefundKey("dep2")).toBeNull();
    expect(readRefundKey("dep3")).toBeNull();
    store.set("lune-exchange.refund-keys", "not json");
    expect(readRefundKey("dep1")).toBeNull();
  });

  test("a link's key is saved when none is stored, and never replaces a stored one", () => {
    expect(refundKeysFor("dep1", keyFragment(KEY_A))).toEqual([KEY_A]);
    expect(readRefundKey("dep1")).toBe(KEY_A);
    expect(refundKeysFor("dep1", "")).toEqual([KEY_A]);
    expect(refundKeysFor("dep1", keyFragment(KEY_B))).toEqual([KEY_B, KEY_A]);
    expect(readRefundKey("dep1")).toBe(KEY_A);
    expect(refundKeysFor("dep9", "#faq")).toEqual([]);
  });

  test("no storage: the link alone still works", () => {
    globalThis.localStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    } as unknown as Storage;
    expect(refundKeysFor("dep1", keyFragment(KEY_A))).toEqual([KEY_A]);
    expect(() => rememberClaim("dep1", "claim1")).not.toThrow();
    expect(findClaim("dep1")).toBeNull();
  });

  test("the claim started for an order", () => {
    rememberClaim("dep1", "claim1");
    expect(findClaim("dep1")).toBe("claim1");
    expect(findClaim("dep2")).toBeNull();
  });

  test("the refund sent on for an order; anything malformed reads as none", () => {
    const sent = { hash: "0xab", url: "https://basescan.org/tx/0xab", amount: "123", to: "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3", at: 1 };
    rememberSent("relay:1", sent);
    expect(findSent("relay:1")).toEqual(sent);
    expect(findSent("relay:2")).toBeNull();
    store.set("lune-exchange.refund-sends", JSON.stringify({ a: "{not json", b: JSON.stringify({ ...sent, amount: "-1" }), c: JSON.stringify({ hash: "x" }) }));
    expect([findSent("a"), findSent("b"), findSent("c")]).toEqual([null, null, null]);
  });
});
