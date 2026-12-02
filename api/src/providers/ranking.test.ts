import { describe, expect, test } from "bun:test";
import type { Quote } from "@lune-exchange/shared/contracts/quote";
import { quote, SOL, USDC } from "@lune-exchange/shared/fixtures";
import { beats, confirmSeconds, rank, score } from "./ranking";

const q = (provider: Quote["provider"], receive: string, extra: Partial<Quote> = {}) => quote([SOL, "1000000000"], [USDC, receive], { provider, ...extra });

describe("rank", () => {
  test("the most delivered first", () => {
    const [a, b, c] = [q("near-intents", "999000"), q("relay", "1000000"), q("kyber", "998000")];
    expect(rank([a, b, c])).toEqual([b, a, c]);
  });

  test("an estimate gives up 10 bps against a firm quote", () => {
    const firm = q("near-intents", "1000000");
    const estimate = q("mayan", "1000900", { firm: false });
    expect(score(estimate) < score(firm)).toBe(true);
    expect(rank([estimate, firm])[0]).toBe(firm);
    const clearlyMore = q("mayan", "1001100", { firm: false });
    expect(rank([firm, clearlyMore])[0]).toBe(clearlyMore);
  });

  test("equal scores go by refund ease: NEAR Intents, Relay, Jupiter, KyberSwap, Mayan", () => {
    const quotes = [q("mayan", "1000000"), q("kyber", "1000000"), q("jupiter", "1000000"), q("relay", "1000000"), q("near-intents", "1000000")];
    expect(rank(quotes).map((x) => x.provider)).toEqual(["near-intents", "relay", "jupiter", "kyber", "mayan"]);
  });

  describe("a faster runner-up", () => {
    const best = q("near-intents", "1000000", { etaSeconds: 600 });
    test("wins within 5 bps when the best takes 2× as long and a minute more", () => {
      const fast = q("relay", "999500", { etaSeconds: 30 });
      expect(rank([best, fast])).toEqual([fast, best]);
    });
    test("loses beyond 5 bps", () => {
      expect(rank([best, q("relay", "999499", { etaSeconds: 30 })])[0]).toBe(best);
    });
    test("loses when not twice as fast", () => {
      expect(rank([best, q("relay", "999900", { etaSeconds: 301 })])[0]).toBe(best);
    });
    test("loses when less than a minute faster", () => {
      const quick = q("near-intents", "1000000", { etaSeconds: 100 });
      expect(rank([quick, q("relay", "999900", { etaSeconds: 41 })])[0]).toBe(quick);
    });
    test("the highest-scoring one of several wins", () => {
      const [a, b] = [q("relay", "999600", { etaSeconds: 20 }), q("kyber", "999800", { etaSeconds: 200 })];
      expect(rank([best, a, b])[0]).toBe(b);
    });
  });

  test("nothing to rank is an empty list", () => expect(rank([])).toEqual([]));
});

test("beats compares scores", () => {
  expect(beats(q("jupiter", "1000001"), q("near-intents", "1000000"))).toBe(true);
  expect(beats(q("jupiter", "1000000"), q("near-intents", "1000000"))).toBe(false);
  expect(beats(q("jupiter", "1"), undefined)).toBe(true);
});

test("confirmation time by chain, short by default", () => {
  expect(confirmSeconds("btc")).toBe(600);
  expect(confirmSeconds("sol")).toBe(1);
  expect(confirmSeconds("base")).toBe(2);
});
