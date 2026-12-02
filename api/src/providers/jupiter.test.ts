import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { BTC, SOL, USDC } from "@lune-exchange/shared/fixtures";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { type Connection, Keypair, PublicKey } from "@solana/web3.js";
import * as envModule from "../env";
import * as solana from "../solana";
import { WSOL } from "../wallet-swap-status";
import { feeAccount, jupiter, toQuote } from "./jupiter";

afterEach(() => mock.restore());

const raw = (platformFee: { amount: string; feeBps: number } | null) => ({
  inAmount: "1000000000",
  outAmount: "139500000",
  otherAmountThreshold: "138800000",
  platformFee,
  routePlan: [],
});

describe("toQuote", () => {
  const now = new Date("2026-11-30T10:00:00.000Z");

  test("maps amounts, prices both sides from the catalog and reports the fee applied", () => {
    expect(toQuote(raw({ amount: "69800", feeBps: 5 }), SOL, USDC, now)).toEqual({
      provider: "jupiter",
      flow: "wallet",
      firm: true,
      send: { token: SOL, amount: "1000000000" },
      receive: { token: USDC, amount: "139500000" },
      minReceive: { token: USDC, amount: "138800000" },
      sendUsd: 140,
      receiveUsd: 139.5,
      feeBps: 5,
      deliveryFee: null,
      etaSeconds: 2,
      quotedAt: now.toISOString(),
    });
  });

  test("no platform fee is a fee of 0; a missing price is null", () => {
    const quote = toQuote(raw(null), SOL, { ...USDC, priceUsd: null }, now);
    expect(quote.feeBps).toBe(0);
    expect(quote.receiveUsd).toBeNull();
  });
});

test("routes two different Solana tokens only, signed by a wallet", () => {
  const amount = 1n;
  expect(jupiter.flowFor({ from: SOL, to: USDC, amount })).toBe("wallet");
  expect(jupiter.flowFor({ from: SOL, to: SOL, amount })).toBeNull();
  expect(jupiter.flowFor({ from: SOL, to: BTC, amount })).toBeNull();
});

describe("feeAccount", () => {
  const wallet = Keypair.generate().publicKey;
  const ata = (mint: string) => getAssociatedTokenAddressSync(new PublicKey(mint), wallet, true, TOKEN_PROGRAM_ID).toBase58();

  /** An RPC where only `existing` token accounts exist, owned by `program`. */
  const stubRpc = (existing: string[], program = TOKEN_PROGRAM_ID) => {
    const getAccountInfo = mock(async (address: PublicKey) => (existing.includes(address.toBase58()) ? { owner: program } : null));
    spyOn(solana, "rpc").mockReturnValue({ getAccountInfo } as unknown as Connection);
    return getAccountInfo;
  };
  const stubEnv = (vars: Record<string, string>) => spyOn(envModule, "env").mockReturnValue(envModule.parseEnv({ FEE_WALLET: wallet.toBase58(), ...vars }));

  test("prefers the output token's account, then the input's (wrapped SOL for SOL)", async () => {
    stubEnv({});
    const usdc = USDC.contract ?? "";
    stubRpc([ata(usdc), ata(WSOL)]);
    expect(await feeAccount(SOL, USDC)).toBe(ata(usdc));
    const other = { ...USDC, assetId: "nep141:other", contract: Keypair.generate().publicKey.toBase58() };
    expect(await feeAccount(SOL, other)).toBe(ata(WSOL));
  });

  test("no fee without a wallet, with FEE_BPS=0, or without a classic token account", async () => {
    const calls = stubRpc([]);
    spyOn(envModule, "env").mockReturnValue(envModule.parseEnv({}));
    expect(await feeAccount(SOL, USDC)).toBeNull();
    mock.restore();
    stubEnv({ FEE_BPS: "0" });
    expect(await feeAccount(SOL, USDC)).toBeNull();
    expect(calls).not.toHaveBeenCalled();
    mock.restore();
    stubEnv({});
    const mint = Keypair.generate().publicKey.toBase58();
    const token2022 = { ...USDC, assetId: "nep141:t22", contract: mint };
    stubRpc([ata(mint)], TOKEN_2022_PROGRAM_ID);
    expect(await feeAccount(token2022, { ...token2022, assetId: "nep141:t22b" })).toBeNull();
  });
});
