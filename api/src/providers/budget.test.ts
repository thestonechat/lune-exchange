import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { z } from "zod";
import { budget, OverBudget, retryAfterMs } from "./budget";
import { isOutage } from "./health";
import { upstream } from "./upstream";

afterEach(() => mock.restore());

const quiet = () => spyOn(console, "warn").mockImplementation(() => {});

test("a budget lets a minute's calls through, then refills evenly", () => {
  quiet();
  const b = budget("Test", 3);
  expect([b.take(0), b.take(0), b.take(0), b.take(0)]).toEqual([true, true, true, false]);
  expect(b.take(19_000)).toBe(false);
  expect(b.take(20_000)).toBe(true);
  expect(b.take(20_000)).toBe(false);
  // Never more than a minute's worth at once.
  expect([b.take(600_000), b.take(600_000), b.take(600_000), b.take(600_000)]).toEqual([true, true, true, false]);
});

test("skips are noted at most once a minute, with how many there were", () => {
  const warn = quiet();
  const b = budget("Test", 1);
  b.take(0);
  for (let i = 0; i < 5; i++) b.take(1_000);
  expect(warn).toHaveBeenCalledTimes(1);
  b.take(61_500);
  b.take(61_500);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn.mock.calls[1]?.[0]).toContain("5 call(s) skipped");
});

test("a pause holds the budget for its length, then refills", () => {
  quiet();
  const b = budget("Test", 60);
  b.pause(30_000, 0);
  expect(b.take(29_999)).toBe(false);
  expect(b.take(30_000)).toBe(true);
});

test("Retry-After in seconds or as a date, within bounds; a minute without one", () => {
  expect(retryAfterMs("12", 0)).toBe(12_000);
  expect(retryAfterMs(new Date(45_000).toUTCString(), 0)).toBe(45_000);
  expect(retryAfterMs("0", 0)).toBe(1_000);
  expect(retryAfterMs("86400", 0)).toBe(600_000);
  expect(retryAfterMs(null)).toBe(60_000);
  expect(retryAfterMs("soon")).toBe(60_000);
});

test("over budget, upstream sends nothing and throws OverBudget, which isn't an outage", async () => {
  quiet();
  const fetched = spyOn(globalThis, "fetch");
  const b = budget("Test", 1);
  b.take();
  const call = upstream("Test", "https://example.test/x", z.object({}), { budget: b });
  await expect(call).rejects.toBeInstanceOf(OverBudget);
  expect(fetched).not.toHaveBeenCalled();
  expect(isOutage(await call.catch((e) => e))).toBe(false);
});

test("a 429 pauses the budget for its Retry-After", async () => {
  quiet();
  const fetched = spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 429, headers: { "retry-after": "30" } }));
  const b = budget("Test", 100);
  await expect(upstream("Test", "https://example.test/x", z.object({}), { budget: b })).rejects.toBeInstanceOf(OverBudget);
  await expect(upstream("Test", "https://example.test/x", z.object({}), { budget: b })).rejects.toBeInstanceOf(OverBudget);
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(b.take(Date.now() + 29_000)).toBe(false);
  expect(b.take(Date.now() + 31_000)).toBe(true);
});
