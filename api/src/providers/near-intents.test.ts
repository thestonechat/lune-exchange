import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { OrderState } from "@lune-exchange/shared/contracts/quote";
import { BTC, SOL, token, USDC } from "@lune-exchange/shared/fixtures";
import { Keypair } from "@solana/web3.js";
import * as catalog from "../catalog";
import * as envModule from "../env";
import { type OneClickQuote, OneClickRefusal, type OneClickStatus, statusValues } from "../oneclick";
import { explain, toQuote, toRequest, toStatus } from "./near-intents";

/** Our fee wallet, and the NEAR Intents account 1Click pays it in (its public key, hex). */
const FEE_WALLET = Keypair.generate().publicKey;
const FEE_ACCOUNT = Buffer.from(FEE_WALLET.toBytes()).toString("hex");

/** env() parses process.env once and caches it, so each test sets the config it needs here instead. */
const stubEnv = (overrides: Partial<envModule.Env> = {}) =>
  spyOn(envModule, "env").mockReturnValue({
    ...envModule.parseEnv({}),
    ONECLICK_URL: "https://1click.test",
    SOLANA_RPC_URL: "https://rpc.test",
    FEE_BPS: 5,
    FEE_WALLET: FEE_WALLET.toBase58(),
    ...overrides,
  });

afterEach(() => mock.restore());

const NOW = Date.parse("2026-11-30T10:00:00.000Z");
const XLM = token("XLM", "stellar", 7);
const input = { from: SOL, to: USDC, amount: 1_000_000_000n };

describe("toRequest", () => {
  test("a dry quote prices with placeholder addresses and a short deadline", () => {
    stubEnv();
    const request = toRequest(input, true, NOW);
    expect(request).toMatchObject({
      dry: true,
      swapType: "EXACT_INPUT",
      originAsset: SOL.assetId,
      destinationAsset: USDC.assetId,
      amount: "1000000000",
      recipient: "So11111111111111111111111111111111111111112",
      refundTo: "So11111111111111111111111111111111111111112",
      slippageTolerance: 50,
      deadline: "2026-11-30T10:10:00.000Z",
    });
    expect(request).not.toHaveProperty("quoteWaitingTimeMs");
    expect(request).not.toHaveProperty("depositMode");
  });

  test("a real order uses the given addresses, the deposit window and lets solvers compete", () => {
    stubEnv();
    const request = toRequest(
      { ...input, recipient: "Recipient1111111111111111111111111111111111", refundTo: "Refund11111111111111111111111111111111111111" },
      false,
      NOW,
    );
    expect(request).toMatchObject({
      dry: false,
      recipient: "Recipient1111111111111111111111111111111111",
      deadline: "2026-11-30T10:30:00.000Z",
      quoteWaitingTimeMs: 3000,
    });
  });

  test("a refund key's account is refunded into NEAR Intents; anything else on the origin chain", () => {
    stubEnv();
    const account = "971da637ef10e9638759937e186df82831e9a17fc5f0957b984652030d30b709";
    expect(toRequest({ ...input, recipient: "r", refundTo: account, refundType: "intents" }, false, NOW)).toMatchObject({
      depositType: "ORIGIN_CHAIN",
      refundType: "INTENTS",
      refundTo: account,
    });
    expect(toRequest({ ...input, refundTo: "w", refundType: "origin_chain" }, false, NOW).refundType).toBe("ORIGIN_CHAIN");
    expect(toRequest(input, true, NOW).refundType).toBe("ORIGIN_CHAIN");
  });

  test("slow chains get more slippage room and a longer deposit window", () => {
    stubEnv();
    expect(toRequest({ ...input, from: BTC }, false, NOW)).toMatchObject({ slippageTolerance: 100, deadline: "2026-11-30T12:00:00.000Z" });
    expect(toRequest({ ...input, from: BTC }, true, NOW).refundTo).toBe("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa");
  });

  test("Stellar deposits are matched by memo", () => {
    stubEnv();
    expect(toRequest({ ...input, from: XLM }, true, NOW).depositMode).toBe("MEMO");
    expect(toRequest({ ...input, to: XLM }, true, NOW)).not.toHaveProperty("depositMode");
  });

  test("our fee goes to the fee wallet's NEAR Intents account, only with a wallet and a nonzero fee", () => {
    stubEnv();
    expect(FEE_ACCOUNT).toMatch(/^[0-9a-f]{64}$/);
    expect(toRequest(input, true, NOW).appFees).toEqual([{ recipient: FEE_ACCOUNT, fee: 5 }]);
    stubEnv({ FEE_WALLET: undefined });
    expect(toRequest(input, true, NOW)).not.toHaveProperty("appFees");
    stubEnv({ FEE_BPS: 0 });
    expect(toRequest(input, true, NOW)).not.toHaveProperty("appFees");
  });

  test("refuses a chain without a placeholder", () => {
    stubEnv();
    const odd = { ...USDC, chain: { id: "nope", name: "Nope", icon: null } };
    expect(() => toRequest({ ...input, to: odd }, true, NOW)).toThrow("isn't supported");
  });
});

const response = (quote: Partial<OneClickQuote["quote"]> = {}): OneClickQuote => ({
  timestamp: "2026-11-30T10:00:00.000Z",
  signature: "ed25519:sig",
  quoteRequest: { originAsset: SOL.assetId, destinationAsset: USDC.assetId, recipient: "rcpt", refundTo: "rfnd", deadline: "2026-11-30T10:30:00.000Z" },
  quote: {
    depositAddress: "Dep1111111111111111111111111111111111111111",
    amountIn: "1000000000",
    amountInUsd: 140.1,
    amountOut: "139500000",
    amountOutUsd: 139.5,
    minAmountOut: "138800000",
    deadline: "2026-11-30T10:30:00.000Z",
    timeEstimate: 20,
    withdrawFee: "2000",
    ...quote,
  },
});

describe("toQuote", () => {
  test("maps amounts, dollar values, our fee and the delivery fee", () => {
    stubEnv();
    expect(toQuote(response(), SOL, USDC)).toEqual({
      provider: "near-intents",
      flow: "deposit",
      firm: true,
      send: { token: SOL, amount: "1000000000" },
      receive: { token: USDC, amount: "139500000" },
      minReceive: { token: USDC, amount: "138800000" },
      sendUsd: 140.1,
      receiveUsd: 139.5,
      feeBps: 5,
      deliveryFee: { token: USDC, amount: "2000" },
      // Solana's confirmation (1 s) + 1Click's own estimate.
      etaSeconds: 21,
      quotedAt: "2026-11-30T10:00:00.000Z",
    });
  });

  test("missing or non-finite USD and a zero delivery fee become null; no recipient means no fee", () => {
    stubEnv({ FEE_WALLET: undefined });
    const quote = toQuote(response({ amountInUsd: null, amountOutUsd: Number.NaN, withdrawFee: "0" }), SOL, USDC);
    expect(quote).toMatchObject({ sendUsd: null, receiveUsd: null, deliveryFee: null, feeBps: 0 });
  });
});

describe("toStatus", () => {
  const status = (value: OneClickStatus["status"], swapDetails: OneClickStatus["swapDetails"] = {}): OneClickStatus => ({
    status: value,
    updatedAt: "2026-11-30T10:05:00.000Z",
    quoteResponse: response({ depositMemo: "42" }),
    swapDetails,
  });
  const stubCatalog = () => spyOn(catalog, "tokenById").mockImplementation(async (id) => (id === SOL.assetId ? SOL : USDC));

  test("maps every 1Click status to our state", async () => {
    stubEnv();
    stubCatalog();
    const expected: Record<OneClickStatus["status"], OrderState> = {
      PENDING_DEPOSIT: "awaiting_deposit",
      KNOWN_DEPOSIT_TX: "deposit_seen",
      INCOMPLETE_DEPOSIT: "incomplete_deposit",
      PROCESSING: "processing",
      SUCCESS: "success",
      REFUNDED: "refunded",
      FAILED: "failed",
    };
    for (const value of statusValues) expect((await toStatus(status(value))).state).toBe(expected[value]);
  });

  test("reads amounts and transactions; delivered only on success; only https explorer links", async () => {
    stubEnv();
    stubCatalog();
    const details = {
      depositedAmount: "1000000000",
      amountOut: "139500000",
      originChainTxHashes: [{ hash: "a", explorerUrl: "https://solscan.io/tx/a" }],
      destinationChainTxHashes: [{ hash: "b", explorerUrl: "javascript:alert(1)" }, { hash: "c" }],
    };
    const done = await toStatus(status("SUCCESS", details));
    expect(done).toMatchObject({
      updatedAt: "2026-11-30T10:05:00.000Z",
      deposited: { token: SOL, amount: "1000000000" },
      delivered: { token: USDC, amount: "139500000" },
      refunded: null,
      refundReason: null,
      depositTxs: [{ hash: "a", url: "https://solscan.io/tx/a" }],
      deliveryTxs: [
        { hash: "b", url: null },
        { hash: "c", url: null },
      ],
      explorerUrl: "https://explorer.near-intents.org/transactions/Dep1111111111111111111111111111111111111111?depositMemo=42",
    });
    expect(done.order.refundType).toBe("origin_chain");
    expect(done.order.deposit).toEqual({ address: "Dep1111111111111111111111111111111111111111", memo: "42", deadline: "2026-11-30T10:30:00.000Z" });

    const refunded = await toStatus(status("REFUNDED", { ...details, refundedAmount: "990000000", refundReason: "Price moved" }));
    expect(refunded).toMatchObject({ delivered: null, refunded: { token: SOL, amount: "990000000" }, refundReason: "Price moved" });
  });

  test("an order without a deposit address is unavailable", async () => {
    stubEnv();
    stubCatalog();
    const broken = { ...status("PENDING_DEPOSIT"), quoteResponse: response({ depositAddress: null }) };
    await expect(toStatus(broken)).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("explain", () => {
  const said = (message: string) => explain(new OneClickRefusal(400, message), { ...input, from: BTC });

  test("pins 1Click's refusals to the field to fix", () => {
    const refund = said("refundTo is not valid");
    expect(refund).toMatchObject({ code: "invalid_request", message: "Refunds of BTC on Bitcoin can't be set up right now. Try another token." });
    expect(refund.field).toBeUndefined();
    expect(said("Invalid recipient address")).toMatchObject({ field: "recipient", message: "Enter a valid Solana address." });
    expect(said("Amount is too low for bridge, try at least 1000. Minimum swap amount is $1.50")).toMatchObject({
      field: "amount",
      message: "Too small to swap. The smallest is $1.50.",
    });
    expect(said("Amount is too low for bridge")).toMatchObject({ field: "amount", message: "This amount is too small to swap. Try a bigger amount." });
  });

  test("anything else is no route, with no field", () => {
    const failure = said("Failed to get quote");
    expect(failure).toMatchObject({ code: "not_found" });
    expect(failure.field).toBeUndefined();
  });
});
