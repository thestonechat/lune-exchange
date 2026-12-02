import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { SOL, USDC as SOL_USDC, token } from "@lune-exchange/shared/fixtures";
import * as envModule from "../env";
import * as evmSwap from "./evm-swap";
import buildBase from "./fixtures/kyber/build-base-usdc-eth.json";
import buildEth from "./fixtures/kyber/build-eth-eth-usdc.json";
import errors from "./fixtures/kyber/errors.json";
import routeBase from "./fixtures/kyber/route-base-usdc-eth.json";
import routeEth from "./fixtures/kyber/route-eth-eth-usdc.json";
import { walletProvider } from "./index";
import { floorOf, kyber, toQuote } from "./kyber";

afterEach(() => mock.restore());

const OWNER = "0xAc996311c41FFCdA956c6D0A6aF0947Fd46D97CD";
const ROUTER = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5";
const FEE_WALLET = "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3";
const ETH = token("ETH", "eth", 18, { assetId: "nep141:eth.omft.near", priceUsd: 1660 });
const USDC = token("USDC", "eth", 6, { contract: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", priceUsd: 1 });
const BASE_ETH = token("ETH", "base", 18, { assetId: "nep141:base.omft.near", priceUsd: 1660 });
const BASE_USDC = token("USDC", "base", 6, { contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", priceUsd: 1 });

const stubEnv = (vars: Record<string, string> = { EVM_FEE_WALLET: FEE_WALLET }) => spyOn(envModule, "env").mockReturnValue(envModule.parseEnv(vars));
/** KyberSwap answering `route` to /routes and `build` to /route/build (status 200 unless given). */
function stubKyber(route: unknown, build: unknown = null, status = 200) {
  return spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL | Request) =>
    Response.json(String(url).includes("/route/build") ? build : route, { status })) as typeof fetch);
}
const urlOf = (fetchMock: ReturnType<typeof stubKyber>, i = 0) => new URL(String(fetchMock.mock.calls[i]?.[0]));
const clone = <T>(value: T): T => structuredClone(value);

test("routes two different tokens on one chain KyberSwap and our wallets both know", () => {
  const amount = 1n;
  const scroll = token("ETH", "scroll", 18);
  expect(kyber.flowFor({ from: ETH, to: USDC, amount })).toBe("wallet");
  expect(kyber.flowFor({ from: BASE_USDC, to: BASE_ETH, amount })).toBe("wallet");
  expect(kyber.flowFor({ from: ETH, to: ETH, amount })).toBeNull();
  expect(kyber.flowFor({ from: ETH, to: BASE_USDC, amount })).toBeNull();
  expect(kyber.flowFor({ from: scroll, to: { ...scroll, assetId: "x", contract: "0xf55bec9cafdbe8730f096aa55dad6d22d44099df" }, amount })).toBeNull();
  expect(kyber.flowFor({ from: SOL, to: SOL_USDC, amount })).toBeNull();
  expect(kyber.flowFor({ from: ETH, to: { ...USDC, contract: "not-an-address" }, amount })).toBeNull();
  expect(walletProvider("kyber")).toBe(kyber);
});

describe("toQuote", () => {
  const now = new Date("2026-11-30T10:00:00.000Z");
  const { amountIn, amountOut } = routeEth.data.routeSummary;

  test("maps the route: receive is already net of our fee, the floor is our slippage off it", () => {
    expect(toQuote(ETH, USDC, { send: amountIn, receive: amountOut, min: floorOf(amountOut).toString() }, 5, now)).toEqual({
      provider: "kyber",
      flow: "wallet",
      firm: true,
      send: { token: ETH, amount: "30000000000000000" },
      receive: { token: USDC, amount: "49800045" },
      minReceive: { token: USDC, amount: "49551044" },
      sendUsd: 49.8,
      receiveUsd: 49.800045,
      feeBps: 5,
      deliveryFee: null,
      etaSeconds: 15,
      quotedAt: now.toISOString(),
    });
  });
});

describe("quote", () => {
  test("asks the public API with our client id and our fee on the output token", async () => {
    stubEnv();
    const fetchMock = stubKyber(routeEth);
    const quote = await kyber.quote({ from: ETH, to: USDC, amount: 30_000_000_000_000_000n });
    expect(quote.receive.amount).toBe("49800045");
    expect(quote.feeBps).toBe(5);
    const url = urlOf(fetchMock);
    expect(url.origin + url.pathname).toBe("https://aggregator-api.kyberswap.com/ethereum/api/v1/routes");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      tokenIn: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
      tokenOut: USDC.contract ?? "",
      amountIn: "30000000000000000",
      feeAmount: "5",
      isInBps: "true",
      chargeFeeBy: "currency_out",
      feeReceiver: FEE_WALLET,
    });
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("x-client-id")).toBe("lune-exchange");
  });

  test("with a key: the gateway and X-Api-Key; without a fee wallet: no fee", async () => {
    stubEnv({ KYBER_API_KEY: "k" });
    const fetchMock = stubKyber(routeEth);
    // Another asset id for the same token: a quote the one above didn't already price.
    const quote = await kyber.quote({ from: ETH, to: { ...USDC, assetId: "nep141:usdc-again" }, amount: 30_000_000_000_000_000n });
    expect(quote.feeBps).toBe(0);
    const url = urlOf(fetchMock);
    expect(url.href.startsWith("https://api.kyberswap.com/swap/ethereum/api/v1/routes?")).toBe(true);
    expect(url.searchParams.has("feeReceiver")).toBe(false);
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("x-api-key")).toBe("k");
  });

  test("a refusal says why: no route, or an amount it can't take; anything else is an outage", async () => {
    stubEnv();
    const cases = [
      [errors.routeNotFound, "not_found"],
      [errors.tokenNotFound, "not_found"],
      [errors.tooLarge, "invalid_request"],
      [errors.badRequest, "unavailable"],
    ] as const;
    for (const [i, [body, code]] of cases.entries()) {
      stubKyber(body, null, 400);
      await expect(kyber.quote({ from: ETH, to: USDC, amount: BigInt(i + 1) })).rejects.toMatchObject({ code });
      mock.restore();
      stubEnv();
    }
  });

  test("a route for another pair or amount is not passed on", async () => {
    stubEnv();
    stubKyber(routeEth);
    await expect(kyber.quote({ from: ETH, to: USDC, amount: 7n })).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("swap", () => {
  const native = { from: ETH, to: USDC, amount: 30_000_000_000_000_000n, owner: OWNER, recipient: OWNER };
  const erc20 = { from: BASE_USDC, to: BASE_ETH, amount: 100_000_000n, owner: OWNER, recipient: OWNER };

  test("native in: the checked router call with the amount as value, no approval", async () => {
    stubEnv();
    const fetchMock = stubKyber(routeEth, buildEth);
    const swap = await kyber.swap(native);
    expect(swap.kind).toBe("evm");
    if (swap.kind !== "evm") return;
    expect(swap.approval).toBeNull();
    expect(swap.transaction).toEqual({ from: OWNER, to: ROUTER, value: "0x6a94d74f430000", data: buildEth.data.data.toLowerCase(), chainId: "0x1" });
    expect(swap.quote).toMatchObject({ receive: { amount: "49800043" }, minReceive: { amount: "49551042" }, etaSeconds: 15 });
    expect(urlOf(fetchMock).searchParams.get("origin")).toBe(OWNER);
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(body).toMatchObject({ sender: OWNER, recipient: OWNER, origin: OWNER, slippageTolerance: 50, routeSummary: routeEth.data.routeSummary });
  });

  test("ERC-20 in: an exact approval of the router first, no value, and its confirmation in the ETA", async () => {
    stubEnv();
    stubKyber(routeBase, buildBase);
    const approval = {
      token: BASE_USDC.contract ?? "",
      spender: ROUTER,
      amount: "100000000",
      transaction: { from: OWNER, to: BASE_USDC.contract ?? "", value: "0x0", data: "0x", chainId: "0x2105" },
    };
    const approve = spyOn(evmSwap, "approvalFor").mockResolvedValue(approval);
    const swap = await kyber.swap(erc20);
    if (swap.kind !== "evm") throw new Error("evm swap expected");
    expect(approve).toHaveBeenCalledWith("base", BASE_USDC.contract, OWNER, ROUTER, 100_000_000n);
    expect(swap.approval).toEqual(approval);
    expect(swap.transaction).toMatchObject({ to: ROUTER, value: "0x0", chainId: "0x2105" });
    expect(swap.quote.etaSeconds).toBe(4);
  });

  test("refuses a build for another recipient, router, value or fee", async () => {
    const tries: [typeof native, unknown, Record<string, string>?][] = [
      [{ ...native, recipient: "0x0000000000000000000000000000000000000002" }, buildEth],
      [native, { data: { ...buildEth.data, routerAddress: "0x0000000000000000000000000000000000000003" } }],
      [native, { data: { ...buildEth.data, transactionValue: "1" } }],
      [native, buildEth, {}],
    ];
    for (const [input, build, vars] of tries) {
      stubEnv(vars);
      stubKyber(routeEth, clone(build));
      await expect(kyber.swap(input)).rejects.toMatchObject({ code: "unavailable" });
      mock.restore();
    }
  });

  test("a route through another router is never built", async () => {
    stubEnv();
    const fetchMock = stubKyber({ data: { ...routeEth.data, routerAddress: "0x0000000000000000000000000000000000000003" } }, buildEth);
    await expect(kyber.swap(native)).rejects.toMatchObject({ code: "unavailable" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("another chain's tokens, or a status on a chain it doesn't route, are refused", async () => {
    await expect(kyber.swap({ ...native, to: BASE_USDC })).rejects.toMatchObject({ code: "not_found" });
    await expect(kyber.walletStatus("scroll", `0x${"1".repeat(64)}`)).rejects.toMatchObject({ code: "not_found" });
  });
});
