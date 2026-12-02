import { expect, test } from "bun:test";
import { base58, fromBase58 } from "./base58";

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));

test("base58 matches Solana's encoding, leading zero bytes included", () => {
  expect(base58(new Uint8Array())).toBe("");
  expect(base58(new Uint8Array([0, 0, 1]))).toBe("112");
  // The default public key (32 zero bytes) and well-known program ids.
  expect(base58(new Uint8Array(32))).toBe("11111111111111111111111111111111");
  expect(base58(bytes("06ddf6e1d765a193d9cbe146ceeb79ac1cb485ed5f5b37913a8cf5857eff00a9"))).toBe("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
  expect(base58(bytes("0479d55bf231c06eee74c56ece681507fdb1b2dea3f48e5102b1cda256bc138f"))).toBe("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
  // Bitcoin's reference vector.
  expect(base58(new TextEncoder().encode("Hello World!"))).toBe("2NEpo7TZRRrLZSi2U");
});

test("fromBase58 reverses it, leading zeros included, and refuses characters outside the alphabet", () => {
  for (const hex of ["", "000001", "0".repeat(64), "06ddf6e1d765a193d9cbe146ceeb79ac1cb485ed5f5b37913a8cf5857eff00a9"]) {
    const original = bytes(hex);
    expect(fromBase58(base58(original))).toEqual(original);
  }
  expect(fromBase58("2NEpo7TZRRrLZSi2U")).toEqual(new TextEncoder().encode("Hello World!"));
  expect(fromBase58("0OIl")).toBeNull();
});
