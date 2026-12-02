import { describe, expect, test } from "bun:test";
import { originRefundPhase, refusalText } from "./use-origin-refund";

const NOW = 1_000_000_000;
const SENT = { hash: "0xab", url: "https://basescan.org/tx/0xab", amount: "1000", to: "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3", at: NOW - 10 * 60_000 };
const read = (amount: bigint | null, failed = false) => ({ failed, amount });

describe("originRefundPhase", () => {
  test("waits for the key; without one, a connected wallet that got the refund, or nothing to do here", () => {
    expect(originRefundPhase(undefined, false, read(null), null, NOW)).toBe("loading");
    expect(originRefundPhase(null, true, read(null), null, NOW)).toBe("wallet");
    expect(originRefundPhase(null, false, read(null), null, NOW)).toBe("no-key");
  });

  test("with the key: the form while there's something to send, empty while there's nothing, the read's failure", () => {
    expect(originRefundPhase("k", false, read(null), null, NOW)).toBe("loading");
    expect(originRefundPhase("k", false, read(null, true), null, NOW)).toBe("error");
    expect(originRefundPhase("k", false, read(0n), null, NOW)).toBe("empty");
    expect(originRefundPhase("k", false, read(1n), null, NOW)).toBe("form");
  });

  test("after a send: sent while settling, while only the unused fee is left, or the balance can't be read", () => {
    expect(originRefundPhase("k", false, read(1000n), { ...SENT, at: NOW - 30_000 }, NOW)).toBe("sent");
    expect(originRefundPhase("k", false, read(12n), SENT, NOW)).toBe("sent");
    expect(originRefundPhase("k", false, read(0n), SENT, NOW)).toBe("sent");
    expect(originRefundPhase("k", false, read(null, true), SENT, NOW)).toBe("sent");
  });

  test("after a send, half of it or more back again (a dropped transfer, new funds) is sent again", () => {
    expect(originRefundPhase("k", false, read(500n), SENT, NOW)).toBe("form");
    expect(originRefundPhase("k", false, read(499n), SENT, NOW)).toBe("sent");
  });
});

test("refusalText says why nothing was signed", () => {
  expect(refusalText("address", "Base")).toBe("Enter a valid Base address.");
  expect(refusalText("fee", "Base")).toContain("more than a tenth");
  expect(refusalText("empty", "Base")).toContain("too little");
  expect(refusalText("numbers", "Base")).toContain("nothing was signed");
  expect(refusalText("chain", "Base")).toContain("nothing was signed");
});
