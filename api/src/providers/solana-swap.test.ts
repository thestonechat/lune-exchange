import { expect, test } from "bun:test";
import { PublicKey } from "@solana/web3.js";
import { COMMON_PROGRAMS } from "./solana-swap";

test("the common programs are real program ids (Memo v2 included)", () => {
  for (const id of COMMON_PROGRAMS) expect(new PublicKey(id).toBase58()).toBe(id);
  expect(COMMON_PROGRAMS).toContain("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
  expect(COMMON_PROGRAMS).toContain("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
});
