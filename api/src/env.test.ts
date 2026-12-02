import { describe, expect, test } from "bun:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import { intentsAccountOf, parseEnv } from "./env";

describe("FEE_WALLET", () => {
  const wallet = Keypair.generate().publicKey.toBase58();

  test("takes a Solana wallet address, and is optional", () => {
    expect(parseEnv({ FEE_WALLET: wallet }).FEE_WALLET).toBe(wallet);
    expect(parseEnv({ FEE_WALLET: "" }).FEE_WALLET).toBeUndefined();
    expect(parseEnv({}).FEE_WALLET).toBeUndefined();
  });

  test("refuses what isn't one, naming the variable but not the value", () => {
    const pda = PublicKey.findProgramAddressSync([Buffer.from("fees")], Keypair.generate().publicKey)[0].toBase58();
    for (const bad of ["fees.near", "0x2d6d2fa8b7a4c0e9b0b4b3e1f8a7d5c6e1a9c3", `${wallet}x`, pda]) {
      expect(() => parseEnv({ FEE_WALLET: bad })).toThrow(/^Invalid server env: FEE_WALLET must be a Solana wallet address/);
      expect(() => parseEnv({ FEE_WALLET: bad })).not.toThrow(bad);
    }
  });

  test("its NEAR Intents account is its public key in lowercase hex", () => {
    const key = Keypair.generate().publicKey;
    const account = intentsAccountOf(key.toBase58());
    expect(account).toMatch(/^[0-9a-f]{64}$/);
    expect(new PublicKey(Buffer.from(account, "hex")).equals(key)).toBe(true);
  });
});

describe("EVM_FEE_WALLET", () => {
  test("takes an EVM address and keeps it checksummed; optional", () => {
    expect(parseEnv({ EVM_FEE_WALLET: "0xa6bf7704d9c37b17ed8b35ca5a314dc98a64acb3" }).EVM_FEE_WALLET).toBe("0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3");
    expect(parseEnv({ EVM_FEE_WALLET: " " }).EVM_FEE_WALLET).toBeUndefined();
  });

  test("refuses a bad checksum, the zero address and non-EVM text", () => {
    for (const bad of ["0xA6bf7704D9c37b17Ed8B35ca5A314Dc98a64Acb3", `0x${"0".repeat(40)}`, "lune.near", "0x1234"]) {
      expect(() => parseEnv({ EVM_FEE_WALLET: bad })).toThrow(/^Invalid server env: EVM_FEE_WALLET must be an EVM address/);
    }
  });
});
