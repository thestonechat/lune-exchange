import { describe, expect, test } from "bun:test";
import { SOL, USDC } from "@lune-exchange/shared/fixtures";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  decodeTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemInstruction, SystemProgram } from "@solana/web3.js";
import { depositInstructions } from "./solana";

const payer = Keypair.generate().publicKey;
const deposit = Keypair.generate().publicKey;
const order = (token: typeof SOL, amount: string) => ({
  send: { token, amount },
  deposit: { address: deposit.toBase58(), memo: null, deadline: "2026-11-30T10:30:00.000Z" },
});

describe("depositInstructions", () => {
  test("native SOL is one system transfer of the exact lamports to the deposit address", () => {
    const instructions = depositInstructions(order(SOL, "1234567891"), payer, null);
    expect(instructions).toHaveLength(1);
    const [transfer] = instructions;
    if (!transfer) throw new Error("no instruction");
    expect(transfer.programId.equals(SystemProgram.programId)).toBe(true);
    const decoded = SystemInstruction.decodeTransfer(transfer);
    expect(decoded.fromPubkey.equals(payer)).toBe(true);
    expect(decoded.toPubkey.equals(deposit)).toBe(true);
    expect(BigInt(decoded.lamports)).toBe(1234567891n);
  });

  test.each([
    ["Token", TOKEN_PROGRAM_ID],
    ["Token-2022", TOKEN_2022_PROGRAM_ID],
  ])("an SPL token (%s) opens the deposit's token account, then a checked transfer", (_, program) => {
    const [create, transfer, ...rest] = depositInstructions(order(USDC, "25000000"), payer, program);
    if (!create || !transfer) throw new Error("missing instructions");
    expect(rest).toHaveLength(0);
    const mintKey = new PublicKey(USDC.contract ?? "");
    const ata = getAssociatedTokenAddressSync(mintKey, deposit, true, program);
    expect(create.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).toBe(true);
    expect([...create.data]).toEqual([1]); // CreateIdempotent
    expect(create.keys.map((k) => k.pubkey.toBase58())).toEqual([payer, ata, deposit, mintKey, SystemProgram.programId, program].map((k) => k.toBase58()));

    const decoded = decodeTransferCheckedInstruction(transfer, program);
    expect(decoded.keys.source.pubkey.equals(getAssociatedTokenAddressSync(mintKey, payer, true, program))).toBe(true);
    expect(decoded.keys.mint.pubkey.equals(mintKey)).toBe(true);
    expect(decoded.keys.destination.pubkey.equals(ata)).toBe(true);
    expect(decoded.keys.owner.pubkey.equals(payer)).toBe(true);
    expect(decoded.data).toMatchObject({ amount: 25000000n, decimals: 6 });
  });

  test("refuses a deposit address that isn't a Solana key", () => {
    expect(() => depositInstructions({ ...order(SOL, "1"), deposit: { address: "0xnope", memo: null, deadline: "" } }, payer, null)).toThrow(
      "not a Solana deposit address",
    );
  });
});
