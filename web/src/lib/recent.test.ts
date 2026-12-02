import { expect, test } from "bun:test";
import { recentHref, toRecent } from "./recent";

const entry = { id: "dep1", memo: null, send: "1 SOL", receive: "140 USDC", createdAt: 1, seenReceive: "140000000", wallet: false, until: null };

test("a stored entry survives the guard; older entries get the newer fields' defaults", () => {
  expect(toRecent(entry)).toEqual(entry);
  expect(toRecent({ id: "dep1", memo: "42", send: "1 SOL", receive: "140 USDC", createdAt: 1 })).toEqual({ ...entry, memo: "42", seenReceive: null });
  // Before wallet swap ids, a wallet swap was the entry with a block height.
  expect(toRecent({ ...entry, id: "sig", wallet: undefined, until: 99 })).toEqual({ ...entry, id: "sig", wallet: true, until: 99 });
});

test("anything else in storage is dropped", () => {
  for (const junk of [null, 1, "x", [], { ...entry, id: 7 }, { ...entry, createdAt: "1" }, { ...entry, send: undefined }]) expect(toRecent(junk)).toBeNull();
});

test("an entry is followed at its order or wallet swap link", () => {
  expect(recentHref({ id: "a b", memo: "m&1", wallet: false, until: null })).toBe("/?order=a%20b&memo=m%261");
  expect(recentHref({ id: "relay:0xabc", memo: null, wallet: false, until: null })).toBe("/?order=relay%3A0xabc");
  expect(recentHref({ id: "sig", memo: null, wallet: true, until: 99 })).toBe("/?tx=sig&until=99");
  expect(recentHref({ id: "kyber:base:0xabc", memo: null, wallet: true, until: null })).toBe("/?tx=kyber%3Abase%3A0xabc");
});
