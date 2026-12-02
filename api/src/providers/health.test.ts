import { afterEach, expect, test } from "bun:test";
import { ApiFailure } from "../http";
import { isHealthy, isOutage, recordFailure, resetHealth } from "./health";

afterEach(resetHealth);

test("3 failures within 5 minutes rest a provider for 2 minutes", () => {
  const t = 1_000_000;
  recordFailure("relay", t);
  recordFailure("relay", t + 60_000);
  expect(isHealthy("relay", t + 60_000)).toBe(true);
  recordFailure("relay", t + 120_000);
  expect(isHealthy("relay", t + 120_001)).toBe(false);
  expect(isHealthy("relay", t + 240_000)).toBe(true);
  expect(isHealthy("kyber", t + 120_001)).toBe(true);
});

test("failures further apart than 5 minutes don't add up", () => {
  const t = 1_000_000;
  recordFailure("mayan", t);
  recordFailure("mayan", t + 200_000);
  recordFailure("mayan", t + 320_000);
  expect(isHealthy("mayan", t + 320_001)).toBe(true);
});

test("a refusal is an answer, an outage is not", () => {
  expect(isOutage(new ApiFailure("not_found", "No swap"))).toBe(false);
  expect(isOutage(new ApiFailure("invalid_request", "Too small", "amount"))).toBe(false);
  expect(isOutage(new ApiFailure("unavailable", "Down"))).toBe(true);
  expect(isOutage(new Error("boom"))).toBe(true);
});
