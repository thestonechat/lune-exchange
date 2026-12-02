import { expect, test } from "bun:test";
import { queries, RELAY_POLL_MS } from "./queries";

/** How soon a query is asked again, for a query in `state` with `data`. */
const stubPoll = (options: { refetchInterval?: unknown }, data: unknown) =>
  (options.refetchInterval as (q: { state: { status: string; error: unknown; data: unknown } }) => number | false)({
    state: { status: "success", error: null, data },
  });

test("Relay orders are polled at most every 10 s, others as before", () => {
  for (const state of ["awaiting_deposit", "processing"]) {
    expect(stubPoll(queries.order("relay:0xabc"), { state })).toBe(RELAY_POLL_MS);
  }
  expect(stubPoll(queries.order("near-intents:0xabc"), { state: "awaiting_deposit" })).toBe(6000);
  expect(stubPoll(queries.order("0xabc"), { state: "processing" })).toBe(3000);
  expect(stubPoll(queries.order("relay:0xabc"), { state: "success" })).toBe(false);
});

test("Relay wallet swaps are polled at most every 10 s, others as before", () => {
  const processing = { state: "processing" };
  expect(stubPoll(queries.walletSwap("relay:base:0xabc", 0), processing)).toBe(RELAY_POLL_MS);
  expect(stubPoll(queries.walletSwap("mayan:eth:0xabc", 0), processing)).toBe(3000);
  expect(stubPoll(queries.walletSwap("5sig", 123), processing)).toBe(1500);
  expect(stubPoll(queries.walletSwap("relay:base:0xabc", 0), { state: "success" })).toBe(false);
});
