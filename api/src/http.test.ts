import { describe, expect, test } from "bun:test";
import { ApiFailure, clientIp, failureOf, rateLimit } from "./http";

describe("rateLimit", () => {
  const limited = (run: () => void) => {
    try {
      run();
      return false;
    } catch (error) {
      return error instanceof ApiFailure && error.code === "rate_limited";
    }
  };

  test("allows perMinute calls per client per bucket, then refuses until the minute is up", () => {
    const t = 1_000_000;
    for (let i = 0; i < 3; i++) expect(limited(() => rateLimit("1.1.1.1", "a", 3, t + i))).toBe(false);
    expect(limited(() => rateLimit("1.1.1.1", "a", 3, t + 10))).toBe(true);
    // Other clients and other buckets count separately.
    expect(limited(() => rateLimit("2.2.2.2", "a", 3, t + 10))).toBe(false);
    expect(limited(() => rateLimit("1.1.1.1", "b", 3, t + 10))).toBe(false);
    expect(limited(() => rateLimit("1.1.1.1", "a", 3, t + 59_999))).toBe(true);
    expect(limited(() => rateLimit("1.1.1.1", "a", 3, t + 60_000))).toBe(false);
  });
});

describe("clientIp", () => {
  const headers = new Headers({ "x-forwarded-for": "1.1.1.1, 10.0.0.1", "cf-connecting-ip": "2.2.2.2" });

  test("reads only the header our proxy sets, else the socket", () => {
    expect(clientIp(headers, "x-forwarded-for", "9.9.9.9")).toBe("1.1.1.1");
    expect(clientIp(headers, "cf-connecting-ip", "9.9.9.9")).toBe("2.2.2.2");
    expect(clientIp(headers, "x-real-ip", "9.9.9.9")).toBe("9.9.9.9");
    expect(clientIp(headers, undefined, "9.9.9.9")).toBe("9.9.9.9");
  });
});

describe("failureOf", () => {
  test("maps an ApiFailure to its status and body", () => {
    expect(failureOf(new ApiFailure("invalid_request", "Bad amount", "amount"))).toEqual({
      status: 400,
      body: { error: { code: "invalid_request", message: "Bad amount", field: "amount" } },
    });
    expect(failureOf(new ApiFailure("restricted", "No")).status).toBe(403);
  });

  test("hides unexpected errors behind a 500", () => {
    const error = console.error;
    console.error = () => {};
    try {
      const { status, body } = failureOf(new Error("secret detail"));
      expect(status).toBe(500);
      expect(JSON.stringify(body)).not.toContain("secret");
    } finally {
      console.error = error;
    }
  });
});
