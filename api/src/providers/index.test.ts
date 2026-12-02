import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { quote, SOL, USDC } from "@lune-exchange/shared/fixtures";
import { ApiFailure } from "../http";
import { OverBudget } from "./budget";
import { isHealthy, resetHealth } from "./health";
import { priceSwap, QUOTE_TIMEOUT_MS } from "./index";
import { jupiter } from "./jupiter";
import { kyber } from "./kyber";
import { mayan } from "./mayan";
import { nearIntents } from "./near-intents";
import { relay } from "./relay";

afterEach(() => {
  mock.restore();
  resetHealth();
});

const input = { from: SOL, to: USDC, amount: 1_000_000_000n, recipient: "owner1111111111111111111111111111111111111" };
const offer = (source: { flowFor: unknown; quote: unknown }, flow: "deposit" | "wallet" | null, result: () => Promise<unknown>) => {
  spyOn(source as typeof kyber, "flowFor").mockReturnValue(flow);
  spyOn(source as typeof kyber, "quote").mockImplementation(result as typeof kyber.quote);
};
const silence = () => {
  for (const source of [relay, kyber, mayan]) spyOn(source, "flowFor").mockReturnValue(null);
};

test("wallet routes are taken only with the wallet that holds `from`; a better one is offered as `better`", async () => {
  silence();
  const deposit = quote([SOL, "1000000000"], [USDC, "1000"]);
  const wallet = quote([SOL, "1000000000"], [USDC, "1010"], { provider: "jupiter", flow: "wallet" });
  offer(nearIntents, "deposit", async () => deposit);
  offer(jupiter, "wallet", async () => wallet);
  expect(await priceSwap(input)).toEqual({ quotes: [deposit], better: wallet });
  expect(await priceSwap({ ...input, owner: input.recipient })).toEqual({ quotes: [wallet, deposit], better: null });
  // Jupiter delivers to the signer: with another recipient it stays locked.
  expect(await priceSwap({ ...input, owner: "other111111111111111111111111111111111111" })).toEqual({ quotes: [deposit], better: wallet });
});

test("a locked quote that doesn't beat the pick is not offered", async () => {
  silence();
  const deposit = quote([SOL, "1000000000"], [USDC, "1000"]);
  offer(nearIntents, "deposit", async () => deposit);
  offer(jupiter, "wallet", async () => quote([SOL, "1000000000"], [USDC, "990"], { provider: "jupiter", flow: "wallet" }));
  expect(await priceSwap(input)).toEqual({ quotes: [deposit], better: null });
});

test("a slow provider is left out after the timeout instead of delaying the answer", async () => {
  silence();
  const deposit = quote([SOL, "1000000000"], [USDC, "1000"]);
  offer(nearIntents, "deposit", async () => deposit);
  offer(jupiter, "wallet", () => new Promise(() => {}));
  const started = Date.now();
  expect(await priceSwap({ ...input, owner: input.recipient })).toEqual({ quotes: [deposit], better: null });
  expect(Date.now() - started).toBeLessThan(QUOTE_TIMEOUT_MS + 500);
});

test("outages rest a provider; refusals don't, and are what the user hears when nothing priced", async () => {
  silence();
  offer(nearIntents, "deposit", async () => Promise.reject(new ApiFailure("invalid_request", "Too small to swap. The smallest is $1.", "amount")));
  offer(jupiter, "wallet", async () => Promise.reject(new ApiFailure("unavailable", "Down")));
  for (let i = 0; i < 3; i++) await expect(priceSwap(input)).rejects.toThrow("Too small to swap. The smallest is $1.");
  expect(isHealthy("jupiter")).toBe(false);
  expect(isHealthy("near-intents")).toBe(true);
});

test("no provider for the pair is not_found", async () => {
  for (const source of [nearIntents, relay, jupiter, kyber, mayan]) spyOn(source, "flowFor").mockReturnValue(null);
  await expect(priceSwap(input)).rejects.toThrow("No swap from SOL to USDC");
});

test("a refusal that comes after the timeout doesn't rest the provider; a late outage does", async () => {
  silence();
  const late = (error: ApiFailure) => () => new Promise((_, reject) => setTimeout(() => reject(error), QUOTE_TIMEOUT_MS + 50));
  offer(nearIntents, "deposit", late(new ApiFailure("invalid_request", "Too large")));
  offer(jupiter, "wallet", late(new ApiFailure("unavailable", "Down")));
  await Promise.all([1, 2, 3].map(() => priceSwap({ ...input, owner: input.recipient }).catch(() => null)));
  await Bun.sleep(100);
  expect(isHealthy("near-intents")).toBe(true);
  expect(isHealthy("jupiter")).toBe(false);
});

test("a provider over its request budget is skipped without counting against its health", async () => {
  silence();
  const deposit = quote([SOL, "1000000000"], [USDC, "1000"]);
  offer(nearIntents, "deposit", async () => deposit);
  offer(relay, "deposit", async () => Promise.reject(new OverBudget()));
  spyOn(jupiter, "flowFor").mockReturnValue(null);
  for (let i = 0; i < 3; i++) expect(await priceSwap(input)).toEqual({ quotes: [deposit], better: null });
  expect(isHealthy("relay")).toBe(true);
});

test("`better` is the best-scoring locked quote", async () => {
  silence();
  // Jupiter is within 5 bps and much faster: it would rank first, but `better` is about the amount.
  const deposit = quote([SOL, "1000000000"], [USDC, "9000"]);
  const best = quote([SOL, "1000000000"], [USDC, "10004"], { provider: "mayan", flow: "wallet", etaSeconds: 600 });
  offer(nearIntents, "deposit", async () => deposit);
  offer(jupiter, "wallet", async () => quote([SOL, "1000000000"], [USDC, "10000"], { provider: "jupiter", flow: "wallet", etaSeconds: 2 }));
  offer(mayan, "wallet", async () => best);
  expect((await priceSwap(input)).better).toEqual(best);
});
