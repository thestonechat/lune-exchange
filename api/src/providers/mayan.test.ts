import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { BTC, SOL, token, USDC } from "@lune-exchange/shared/fixtures";
import * as envModule from "../env";
import evmEthSol from "./fixtures/mayan/evm-eth-sol.json";
import evmUsdcBaseSol from "./fixtures/mayan/evm-usdc-base-sol.json";
import tooSmall from "./fixtures/mayan/refusal-too-small.json";
import completedEthSol from "./fixtures/mayan/status-completed-eth-sol.json";
import completedSolEth from "./fixtures/mayan/status-completed-sol-eth.json";
import inProgress from "./fixtures/mayan/status-inprogress.json";
import refunded from "./fixtures/mayan/status-refunded.json";
import { mayan, toQuote } from "./mayan";
import { type MayanQuote, swiftQuote } from "./mayan-quote";
import { toStatus } from "./mayan-status";
import type { WalletSwapInput } from "./types";

afterEach(() => mock.restore());

// The research addresses the fixtures were built for (no funds), and the stand-in fee wallets.
const OWNER_EVM = "0xAc996311c41FFCdA956c6D0A6aF0947Fd46D97CD";
const OWNER_SOL = "9kVesLigvCLyHsuFsX72SUVFDH5nG8TL2mE3ZwjRBJge";
const FEE_EVM = "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3";
const FEE_SOL = "4N5X36bCZM2T6VNAR8MYLDuZcLc5gyicnMPNuchBST1E";

const ETH = token("ETH", "eth", 18, { assetId: "nep141:eth.omft.near", priceUsd: 3000 });
const USDC_BASE = token("USDC", "base", 6, { contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", priceUsd: 1 });
const USDC_ARB = token("USDC", "arb", 6, { contract: "0xaf88d065e77c8cc2239327c5edb3a432268e5831", priceUsd: 1 });
const USDT_ETH = token("USDT", "eth", 6, { contract: "0xdac17f958d2ee523a2206206994597c13d831ec7", priceUsd: 1 });

const stubEnv = (vars: Record<string, string> = { EVM_FEE_WALLET: FEE_EVM, FEE_WALLET: FEE_SOL }) =>
  spyOn(envModule, "env").mockReturnValue(envModule.parseEnv(vars));

const quoteOf = (fixture: { quote: unknown }) => fixture.quote as MayanQuote;

const ethToSol: WalletSwapInput = { from: ETH, to: SOL, amount: 330_000_000_000_000_000n, owner: OWNER_EVM, recipient: OWNER_SOL };

test("routes Solana to and from the EVM chains Swift runs on, and nothing else", () => {
  const amount = 1n;
  expect(mayan.flowFor({ from: ETH, to: SOL, amount })).toBe("wallet");
  expect(mayan.flowFor({ from: USDC, to: USDC_ARB, amount })).toBe("wallet");
  expect(mayan.flowFor({ from: SOL, to: USDC, amount })).toBeNull();
  expect(mayan.flowFor({ from: ETH, to: USDC_BASE, amount })).toBeNull();
  expect(mayan.flowFor({ from: BTC, to: SOL, amount })).toBeNull();
  expect(mayan.flowFor({ from: token("XDAI", "gnosis", 18), to: SOL, amount })).toBeNull();
  expect(mayan.flowFor({ from: token("X", "base", 6, { contract: "not-an-address" }), to: SOL, amount })).toBeNull();
});

describe("toQuote", () => {
  const now = new Date("2026-11-30T10:00:00.000Z");

  test("a Guaranteed Price quote is firm; amounts in base units, ETA from the origin's confirmation", () => {
    expect(toQuote(quoteOf(evmUsdcBaseSol), USDC_BASE, USDC, undefined, now)).toEqual({
      provider: "mayan",
      flow: "wallet",
      firm: true,
      send: { token: USDC_BASE, amount: "1000000000" },
      receive: { token: USDC, amount: "998965488" },
      minReceive: { token: USDC, amount: "998965488" },
      sendUsd: 1000,
      receiveUsd: 998.965488,
      feeBps: 5,
      deliveryFee: null,
      etaSeconds: 2 + 3,
      quotedAt: now.toISOString(),
    });
  });

  test("an auction is an estimate, with its floor", () => {
    const quote = toQuote(quoteOf(evmEthSol), ETH, SOL, undefined, now);
    expect(quote.firm).toBe(false);
    expect(quote.receive.amount).toBe("7682069424");
    expect(quote.minReceive.amount).toBe("7605248730");
    expect(quote.etaSeconds).toBe(15 + 3);
  });
});

describe("swiftQuote", () => {
  const stubMayan = (status: number, body: unknown) =>
    spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

  test("asks for Swift only, with our fee wallet on each network, and checks the answer is the swap asked", async () => {
    stubEnv();
    const fetchMock = stubMayan(201, { quotes: [quoteOf(evmEthSol)] });
    const quote = await swiftQuote(ethToSol, { owner: OWNER_EVM, recipient: OWNER_SOL });
    expect(quote.expectedAmountOutBaseUnits).toBe("7682069424");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://price-api.mayan.finance/v3/quote");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      amountIn64: "330000000000000000",
      fromChain: "ethereum",
      fromToken: "0x0000000000000000000000000000000000000000",
      toChain: "solana",
      toToken: "0x0000000000000000000000000000000000000000",
      swift: true,
      mctp: false,
      fastMctp: false,
      wormhole: false,
      gasless: false,
      forwarderAddress: "0x337685fdaB40D39bd02028545a4FfA7D287cC3E2",
      sdkVersion: "16_1_0",
      referrers: { evm: [{ address: FEE_EVM, bps: 5 }], solana: [{ address: FEE_SOL, bps: 5 }] },
      destinationAddress: OWNER_SOL,
      swapperAddress: OWNER_EVM,
    });
  });

  test("no fee wallets: no referrers; a quote for another amount is no route", async () => {
    stubEnv({});
    const fetchMock = stubMayan(201, { quotes: [quoteOf(evmEthSol)] });
    await expect(swiftQuote({ ...ethToSol, amount: 1n })).rejects.toMatchObject({ code: "not_found" });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).referrers).toBeUndefined();
  });

  test("an amount below Swift's minimum names it", async () => {
    stubEnv();
    stubMayan(406, tooSmall);
    await expect(swiftQuote(ethToSol)).rejects.toMatchObject({
      code: "invalid_request",
      field: "amount",
      message: "Too small to swap. The smallest is about 0.0006048 ETH.",
    });
  });
});

describe("toStatus", () => {
  const tokens = [ETH, SOL, USDC, USDT_ETH];
  const ref = "0xref";

  test("completed: what left and what arrived, in our tokens", () => {
    expect(toStatus(completedEthSol, ref, tokens)).toEqual({
      state: "success",
      sent: { token: ETH, amount: "20555760000000000" },
      received: { token: SOL, amount: "477830710" },
      owner: completedEthSol.trader,
      recipient: completedEthSol.destAddress,
      explorerUrl: "https://explorer.mayan.finance/tx/0xref",
    });
    expect(toStatus(completedSolEth, ref, tokens)).toMatchObject({ state: "success", sent: { token: SOL, amount: "37682462000" }, received: { token: ETH } });
  });

  test("refunded: what came back, on the chain it left; a token we don't list reads null", () => {
    expect(toStatus(refunded, ref, tokens)).toMatchObject({
      state: "refunded",
      sent: { token: USDT_ETH, amount: "1986189" },
      received: { token: USDT_ETH, amount: "1909918" },
    });
    expect(toStatus(refunded, ref, [ETH]).received).toBeNull();
  });

  test("in progress: nothing arrived yet", () => {
    expect(toStatus(inProgress, ref, tokens)).toMatchObject({ state: "processing", received: null });
  });
});

test("the API's sdkVersion is the pinned SDK's", async () => {
  const { getSdkVersion } = await import("@mayanfinance/swap-sdk");
  const { SDK_VERSION } = await import("./mayan-quote");
  expect(getSdkVersion()).toBe(SDK_VERSION);
});
