import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { OverBudget } from "./budget";
import { ADI, ARB_USDC, BASE_ETH, BASE_USDC, BTC, ETH, ETH_USDC, EVM, FEE, raw, SOL, SOLANA, stubEnv, TRON_USDT, TRX, USDC, v2, v3 } from "./fixtures/relay";
import { relay } from "./relay";
import { RELAY_BUDGETS, type RelayPrice, refusal } from "./relay-client";
import { amountBucket, flowFor, routable, scaled, toBody, toQuote, worthAsking } from "./relay-quote";

afterEach(() => mock.restore());

const NOW = new Date("2026-11-30T15:00:00.000Z");

describe("flowFor", () => {
  const cases: [string, Token, Token, string | undefined, string | null][] = [
    ["EVM token with a wallet, cross-chain", BASE_USDC, USDC, EVM, "wallet"],
    ["EVM same-chain with a wallet (KyberSwap's: Relay's router calls can't be checked)", ETH, ETH_USDC, EVM, null],
    ["Solana to an EVM chain with a wallet", SOL, ETH_USDC, SOLANA, "wallet"],
    ["Solana to Solana (Jupiter's)", SOL, USDC, SOLANA, null],
    ["to Bitcoin with a wallet", ETH, BTC, EVM, "wallet"],
    ["to Tron with a wallet", ETH, TRX, EVM, "wallet"],
    ["from Bitcoin", BTC, ETH, undefined, null],
    ["from Tron", TRX, ETH, undefined, null],
    ["from a chain Relay doesn't route", ADI, ETH, EVM, null],
    ["the same token", ETH, ETH, EVM, null],
    ["native EVM coin without a wallet, cross-chain", ETH, SOL, undefined, "deposit"],
    ["native EVM coin without a wallet, to Bitcoin", BASE_ETH, BTC, undefined, "deposit"],
    ["EVM token without a wallet (NEAR Intents')", BASE_USDC, USDC, undefined, null],
    ["native EVM coin without a wallet, same chain", BASE_ETH, BASE_USDC, undefined, null],
    ["SOL without a wallet, keyless", SOL, ETH, undefined, null],
  ];
  test.each(cases)("%s", (_, from, to, owner, flow) => {
    stubEnv();
    expect(flowFor({ from, to, amount: 1n, owner })).toBe(flow as never);
  });

  test("no deposit route without ORDER_SECRET; SOL deposits with RELAY_API_KEY", () => {
    stubEnv({ ORDER_SECRET: undefined });
    expect(flowFor({ from: ETH, to: SOL, amount: 1n })).toBeNull();
    mock.restore();
    stubEnv({ RELAY_API_KEY: "key" });
    expect(flowFor({ from: SOL, to: ETH, amount: 1n })).toBe("deposit");
  });
});

describe("toBody", () => {
  test("a wallet quote is for the owner, with slippage and our fee", () => {
    stubEnv();
    expect(toBody({ from: BASE_USDC, to: USDC, amount: 100_000_000n, owner: EVM, recipient: SOLANA }, "wallet")).toEqual({
      user: EVM,
      recipient: SOLANA,
      originChainId: 8453,
      destinationChainId: 792703809,
      originCurrency: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      destinationCurrency: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      amount: "100000000",
      tradeType: "EXACT_INPUT",
      slippageTolerance: "50",
      appFees: [{ recipient: FEE, fee: "5" }],
    });
  });

  test("a deposit quote asks for a strict address, refunded to a placeholder while browsing", () => {
    stubEnv({ EVM_FEE_WALLET: undefined });
    const body = toBody({ from: ETH, to: BTC, amount: 1n }, "deposit");
    expect(body).toMatchObject({
      user: "0x0000000000000000000000000000000000000001",
      refundTo: "0x0000000000000000000000000000000000000001",
      recipient: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
      originCurrency: "0x0000000000000000000000000000000000000000",
      destinationCurrency: "bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8",
      useDepositAddress: true,
      strict: true,
    });
    expect(body).not.toHaveProperty("appFees");
    expect(toBody({ from: ETH, to: TRX, amount: 1n, owner: EVM }, "wallet").recipient).toBe("TLsV52sRDL79HXGGm9yzwKibb6BeruhUzy");
  });
});

describe("toQuote", () => {
  test("v2 and v3 answers map to the same quote", async () => {
    stubEnv();
    const input = { from: BASE_USDC, to: USDC, amount: 100_000_000n, owner: EVM };
    const quote = toQuote(await v2("wallet-base-usdc-to-sol-usdc"), input, "wallet", NOW);
    expect(quote).toEqual({
      provider: "relay",
      flow: "wallet",
      firm: true,
      send: { token: BASE_USDC, amount: "100000000" },
      receive: { token: USDC, amount: "99772734" },
      minReceive: { token: USDC, amount: "99273871" },
      sendUsd: 100,
      receiveUsd: 99.772734,
      feeBps: 5,
      deliveryFee: null,
      etaSeconds: 2 + 1,
      quotedAt: NOW.toISOString(),
    });
    expect(toQuote(await v3("wallet-base-usdc-to-sol-usdc"), input, "wallet", NOW)).toEqual(quote);
  });

  test("Ethereum adds its confirmation; a same-chain swap is its one transaction", async () => {
    stubEnv({ EVM_FEE_WALLET: undefined });
    const deposit = toQuote(await v2("deposit-eth-to-sol"), { from: ETH, to: SOL, amount: 10n ** 17n }, "deposit", NOW);
    expect(deposit).toMatchObject({ flow: "deposit", etaSeconds: 15 + 1, feeBps: 0, minReceive: { amount: "2303213407" } });
    const same = toQuote(await v2("wallet-eth-usdc-to-eth"), { from: ETH_USDC, to: ETH, amount: 100_000_000n, owner: EVM }, "wallet", NOW);
    expect(same.etaSeconds).toBe(15);
  });
});

describe("routable", () => {
  test("only a direct deposit, with no swap before it", async () => {
    const quote = await v2("wallet-sol-usdc-to-base-usdc");
    expect(routable(quote)).toBe(true);
    const leg = quote.details.route?.origin;
    if (!leg) throw new Error("no route");
    leg.outputCurrency.currency.address = "So11111111111111111111111111111111111111112";
    expect(routable(quote)).toBe(false);
  });
});

describe("refusal", () => {
  test("Relay's error codes, in words the user can act on", () => {
    const said = (errorCode: string) => refusal(400, { message: "x", errorCode }, "Solana");
    expect(said("AMOUNT_TOO_LOW")).toMatchObject({ code: "invalid_request", field: "amount" });
    expect(said("AMOUNT_TOO_HIGH")).toMatchObject({ code: "invalid_request", field: "amount" });
    expect(said("NO_SWAP_ROUTES_FOUND")).toMatchObject({ code: "not_found" });
    expect(said("UNSUPPORTED_CURRENCY")).toMatchObject({ code: "not_found" });
    expect(said("INVALID_RECIPIENT")).toMatchObject({ code: "invalid_request", field: "recipient", message: "Enter a valid Solana address." });
    expect(said("SANCTIONED_WALLET_ADDRESS")).toMatchObject({ code: "restricted" });
    expect(said("INVALID_REQUEST_PARAMS")).toMatchObject({ code: "unavailable" });
    // /price answers without a code.
    expect(refusal(400, { message: "Invalid input currency" }, "Bitcoin")).toMatchObject({ code: "not_found" });
  });
});

describe("browsing", () => {
  const wallet = (from: Token, to: Token) => ({ from, to, amount: 1n, owner: from.chain.id === "sol" ? SOLANA : EVM });
  const cases: [string, ReturnType<typeof wallet>, "deposit" | "wallet", boolean][] = [
    ["stablecoins between chains", wallet(BASE_USDC, USDC), "wallet", true],
    ["one coin between chains", wallet(ETH, BASE_ETH), "wallet", true],
    ["SOL to an EVM token", wallet(SOL, ETH_USDC), "wallet", false],
    ["ETH to a Solana token", wallet(ETH, USDC), "wallet", false],
    ["USDT on Tron", wallet(ETH, TRON_USDT), "wallet", true],
    ["a native-coin deposit", { from: ETH, to: SOL, amount: 1n, owner: undefined as never }, "deposit", true],
    ["a native-coin deposit to Bitcoin", { from: ETH, to: BTC, amount: 1n, owner: undefined as never }, "deposit", false],
  ];
  test.each(cases)("worth asking: %s", (_, input, flow, worth) => {
    expect(worthAsking(input, flow)).toBe(worth);
  });

  test("amounts of about the same dollar value share a bucket", () => {
    expect(amountBucket(ARB_USDC, 1_000_000_000n)).toBe(amountBucket(ARB_USDC, 1_040_000_000n));
    expect(amountBucket(ARB_USDC, 1_000_000_000n)).not.toBe(amountBucket(ARB_USDC, 1_060_000_000n));
    expect(amountBucket(TRX, 123_000_000n)).toBe(amountBucket(TRX, 124_000_000n));
  });

  test("a bucket's price, scaled to another amount", async () => {
    const { details } = (await raw("price-arb-usdc-to-eth-usdc")) as { details: RelayPrice };
    const price = details;
    expect(scaled(price, 1_000_000_000n)).toBe(price);
    const more = scaled(price, 1_040_000_000n);
    expect(more.currencyIn.amount).toBe("1040000000");
    expect(more.currencyOut.amount).toBe(((BigInt(price.currencyOut.amount) * 104n) / 100n).toString());
    expect(more.currencyOut.minimumAmount).toBe(((BigInt(price.currencyOut.minimumAmount) * 104n) / 100n).toString());
  });

  test("quotes from /price, one call per bucket; over the budget Relay is skipped, not failed", async () => {
    stubEnv({ RELAY_API_KEY: "key" });
    spyOn(console, "warn").mockImplementation(() => {});
    const body = await raw("price-arb-usdc-to-eth-usdc");
    const fetched = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json(body)) as unknown as typeof fetch);
    const input = { from: ARB_USDC, to: ETH_USDC, amount: 1_000_000_000n, owner: EVM, recipient: EVM };
    const quote = await relay.quote(input);
    expect(quote).toMatchObject({ provider: "relay", flow: "wallet", firm: true, receive: { amount: "999348613" } });
    expect(new URL(String(fetched.mock.calls[0]?.[0])).pathname).toBe("/price");
    await relay.quote({ ...input, amount: 1_010_000_000n });
    expect(fetched).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 100; i++) RELAY_BUDGETS.price.take();
    await expect(relay.quote({ ...input, amount: 5_000_000_000n })).rejects.toBeInstanceOf(OverBudget);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
