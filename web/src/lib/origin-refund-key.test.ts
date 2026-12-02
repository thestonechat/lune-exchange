import { describe, expect, test } from "bun:test";
import type { EvmRefundPrepared, SolanaRefundPrepared } from "@lune-exchange/shared/contracts/refund";
import { addressOf, keyFor, newOriginRefundKey, refundAmounts, signRefund } from "./origin-refund-key";

const secretOf = (hex: string) => Buffer.from(hex, "hex").toString("base64url");

// web3.js's documented account: this private key's address.
const EVM_SECRET = secretOf("4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318");
const EVM_ADDRESS = "0x2c7536E3605D9C16a7a3D7b1898e529396a65c23";
// RFC 8032, test 1, as a Solana keypair seed (Keypair.fromSeed gives this address).
const SOL_SECRET = secretOf("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
const SOL_ADDRESS = "FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z";

const EVM_TO = "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3";
const SOL_TO = "9kVesLigvCLyHsuFsX72SUVFDH5nG8TL2mE3ZwjRBJge";

/** Fees are 21,000 × 12,000,000 wei: the balance is that plus 123456789012345678 wei. */
const EVM_PREPARED: EvmRefundPrepared = {
  kind: "evm",
  chainId: 8453,
  nonce: 7,
  gasLimit: "21000",
  maxFeePerGas: "12000000",
  maxPriorityFeePerGas: "1000000",
  l1Fee: "0",
  balance: (123_456_789_012_345_678n + 21_000n * 12_000_000n).toString(),
};
/** 1000 units at 25,000 micro-lamports: 25 lamports on top of 5000. */
const SOL_PREPARED: SolanaRefundPrepared = {
  kind: "solana",
  blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N",
  lastValidBlockHeight: 300_000_000,
  computeUnitLimit: 1000,
  computeUnitPrice: "25000",
  fee: "5025",
  balance: (123_456_789 + 5025).toString(),
};

describe("origin refund keys", () => {
  test("a known private key gives its known EVM address (EIP-55) and Solana address", async () => {
    expect(await addressOf("base", EVM_SECRET)).toBe(EVM_ADDRESS);
    expect(await addressOf("eth", EVM_SECRET)).toBe(EVM_ADDRESS);
    expect(await addressOf("sol", SOL_SECRET)).toBe(SOL_ADDRESS);
  });

  test("a new key: 32 random bytes as base64url, controlling the address it comes with", async () => {
    const evm = await newOriginRefundKey("arb");
    const sol = await newOriginRefundKey("sol");
    expect(evm.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(evm.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(sol.address).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    expect(await addressOf("arb", evm.secret)).toBe(evm.address);
    expect(await addressOf("sol", sol.secret)).toBe(sol.address);
    expect((await newOriginRefundKey("arb")).secret).not.toBe(evm.secret);
  });

  test("no key for chains without refunds here, nor from a malformed secret", async () => {
    await expect(newOriginRefundKey("btc")).rejects.toThrow();
    await expect(newOriginRefundKey("hypercore")).rejects.toThrow();
    expect(await addressOf("btc", EVM_SECRET)).toBeNull();
    expect(await addressOf("base", "short")).toBeNull();
    // Zero isn't a secp256k1 key.
    expect(await addressOf("base", secretOf("00".repeat(32)))).toBeNull();
  });

  test("the key for an address is the one controlling it (any case on EVM)", async () => {
    const other = await newOriginRefundKey("base");
    expect(await keyFor("base", EVM_ADDRESS.toLowerCase(), [other.secret, EVM_SECRET])).toBe(EVM_SECRET);
    expect(await keyFor("sol", SOL_ADDRESS, [EVM_SECRET, SOL_SECRET])).toBe(SOL_SECRET);
    expect(await keyFor("sol", SOL_ADDRESS.toLowerCase(), [SOL_SECRET])).toBeNull();
    expect(await keyFor("base", EVM_ADDRESS, [other.secret])).toBeNull();
  });
});

describe("refundAmounts", () => {
  test("sends the balance less the most the fee can be", () => {
    expect(refundAmounts("base", EVM_PREPARED, EVM_ADDRESS, EVM_TO)).toEqual({ send: 123_456_789_012_345_678n, fee: 252_000_000_000n });
    expect(refundAmounts("base", { ...EVM_PREPARED, l1Fee: "1000" }, EVM_ADDRESS, EVM_TO)).toEqual({ send: 123_456_789_012_344_678n, fee: 252_000_001_000n });
    expect(refundAmounts("sol", SOL_PREPARED, SOL_ADDRESS, SOL_TO)).toEqual({ send: 123_456_789n, fee: 5025n });
  });

  test("refuses another chain's numbers", () => {
    expect(refundAmounts("arb", EVM_PREPARED, EVM_ADDRESS, EVM_TO)).toBe("chain");
    expect(refundAmounts("base", SOL_PREPARED, EVM_ADDRESS, EVM_TO)).toBe("chain");
    expect(refundAmounts("sol", EVM_PREPARED, SOL_ADDRESS, SOL_TO)).toBe("chain");
  });

  test("refuses a bad destination: malformed, a broken checksum, the other family, the key itself", () => {
    expect(refundAmounts("base", EVM_PREPARED, EVM_ADDRESS, "0x1234")).toBe("address");
    expect(refundAmounts("base", EVM_PREPARED, EVM_ADDRESS, EVM_TO.replace("a6BF", "a6bF"))).toBe("address");
    expect(refundAmounts("base", EVM_PREPARED, EVM_ADDRESS, EVM_TO.toLowerCase())).not.toBe("address");
    expect(refundAmounts("base", EVM_PREPARED, EVM_ADDRESS, SOL_TO)).toBe("address");
    expect(refundAmounts("base", EVM_PREPARED, EVM_ADDRESS, EVM_ADDRESS.toLowerCase())).toBe("address");
    expect(refundAmounts("sol", SOL_PREPARED, SOL_ADDRESS, "0OIl")).toBe("address");
    expect(refundAmounts("sol", SOL_PREPARED, SOL_ADDRESS, SOL_ADDRESS)).toBe("address");
  });

  test("refuses numbers out of any sane range", () => {
    const evm = (changes: Partial<EvmRefundPrepared>) => refundAmounts("base", { ...EVM_PREPARED, ...changes }, EVM_ADDRESS, EVM_TO);
    expect(evm({ gasLimit: "20999" })).toBe("numbers");
    expect(evm({ gasLimit: "1000001" })).toBe("numbers");
    expect(evm({ maxPriorityFeePerGas: "12000001" })).toBe("numbers");
    expect(evm({ maxFeePerGas: "-1" })).toBe("numbers");
    expect(evm({ l1Fee: "1e9" })).toBe("numbers");
    expect(evm({ nonce: 1.5 })).toBe("numbers");
    const sol = (changes: Partial<SolanaRefundPrepared>) => refundAmounts("sol", { ...SOL_PREPARED, ...changes }, SOL_ADDRESS, SOL_TO);
    expect(sol({ fee: "5000" })).toBe("numbers");
    expect(sol({ computeUnitLimit: 0 })).toBe("numbers");
    expect(sol({ computeUnitLimit: 1_400_001 })).toBe("numbers");
    expect(sol({ blockhash: "1111" })).toBe("numbers");
  });

  test("refuses when nothing is left, or the fee takes more than a tenth", () => {
    expect(refundAmounts("base", { ...EVM_PREPARED, balance: "252000000000" }, EVM_ADDRESS, EVM_TO)).toBe("empty");
    expect(refundAmounts("base", { ...EVM_PREPARED, balance: "2519999999999" }, EVM_ADDRESS, EVM_TO)).toBe("fee");
    expect(refundAmounts("base", { ...EVM_PREPARED, balance: "2520000000000" }, EVM_ADDRESS, EVM_TO)).toEqual({
      send: 2_268_000_000_000n,
      fee: 252_000_000_000n,
    });
    expect(refundAmounts("sol", { ...SOL_PREPARED, balance: "5025" }, SOL_ADDRESS, SOL_TO)).toBe("empty");
    expect(refundAmounts("sol", { ...SOL_PREPARED, balance: "50249" }, SOL_ADDRESS, SOL_TO)).toBe("fee");
  });
});

describe("signRefund", () => {
  test("an EIP-1559 transfer, byte for byte what viem signs for the same fields (RFC 6979)", async () => {
    expect(await signRefund("base", EVM_SECRET, EVM_PREPARED, EVM_TO)).toBe(
      "0x02f87282210507830f424083b71b0082520894a6bf7704d9c37b17ed8b35ca5a314dc98a64acb38801b69b4ba630f34e80c001a0f97fd628167e8d7e3070bd86d72b103ca6a74216e2b436b9c3fe7ff6601fe889a011581e9fb6dcceb621f43d915f27d2c1d938a369bbe346e1af3864be5f4676c1",
    );
  });

  test("a Solana transfer, byte for byte what @solana/web3.js signs for the same instructions", async () => {
    expect(await signRefund("sol", SOL_SECRET, SOL_PREPARED, SOL_TO)).toBe(
      "AUqNTCzNdgl/LpAt/65tXDuYjfu1xdWnfO8NLeYO24feREoMkJczMKlAXgdGP8+SuVdQSDEesZsttDj1vkDySA0BAAIE11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURqCAd49+LpKmMgD9gqJHiF24G8nUHOdl3wVXFshG2SRLwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwZGb+UhFzL/7K26csOb57yM5bvF9xJrLEObOkAAAADMSQ6SjNLjhzuzQ/yV2jMXnKYPTb9GwsNukSmdVdTmuQMDAAUC6AMAAAMACQOoYQAAAAAAAAICAAEMAgAAABXNWwcAAAAA",
    );
  });

  test("won't sign what refundAmounts refuses, or with a malformed key", async () => {
    await expect(signRefund("base", EVM_SECRET, { ...EVM_PREPARED, chainId: 1 }, EVM_TO)).rejects.toThrow("chain");
    await expect(signRefund("base", EVM_SECRET, { ...EVM_PREPARED, balance: "1" }, EVM_TO)).rejects.toThrow("empty");
    await expect(signRefund("base", "short", EVM_PREPARED, EVM_TO)).rejects.toThrow();
    await expect(signRefund("sol", SOL_SECRET, SOL_PREPARED, "nope")).rejects.toThrow();
  });
});
