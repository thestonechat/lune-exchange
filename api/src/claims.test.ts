import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Claim, ClaimBalance } from "@lune-exchange/shared/contracts/claim";
import type { ApiErrorBody, Order, Quote } from "@lune-exchange/shared/contracts/quote";
import { BTC, SOL, token, USDC } from "@lune-exchange/shared/fixtures";
import { createApp } from "./app";
import * as catalog from "./catalog";
import { explainClaim, toClaimRequest } from "./claims";
import * as envModule from "./env";
import { OneClickRefusal } from "./oneclick";
import * as sanctions from "./sanctions";

afterEach(() => mock.restore());

const NOW = Date.parse("2026-11-30T10:00:00.000Z");
const ACCOUNT = "971da637ef10e9638759937e186df82831e9a17fc5f0957b984652030d30b709";
const BTC_ADDRESS = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
const SOL_ADDRESS = "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi";
const SANCTIONED = "0x1CAb8177ACe78b1B6B1c393371F4f2dCAE40CbEB";
const DEPOSIT = "f1ec609d076587bb7b92939c38f22b48235c71282a9e1a3fb6c5857a801e5c88";
const BASE_USDC = token("USDC", "base", 6);
const HYPE_USDC = token("USDC", "hypercore", 6, { assetId: "1cs_v1:hypercore:usdc" });
const TOKENS = [SOL, USDC, BTC, BASE_USDC, HYPE_USDC];

const stubEnv = () =>
  spyOn(envModule, "env").mockReturnValue({
    ...envModule.parseEnv({}),
    ONECLICK_URL: "https://1click.test",
    ONECLICK_API_KEY: "partner-key",
    NEAR_RPC_URL: "https://rpc.near.test/",
  });
const stubCatalog = () => {
  const find = async (id: string) => {
    const found = TOKENS.find((t) => t.assetId === id);
    if (!found) throw new Error(`no token ${id}`);
    return found;
  };
  spyOn(catalog, "tokenById").mockImplementation(find);
  spyOn(catalog, "offeredToken").mockImplementation(find);
};

type Call = { url: string; headers: Headers; body: Record<string, unknown> | null };
/** Answers fetches by path ("/v0/quote", or "rpc" for NEAR RPC) and records them. */
function stubFetch(answers: Record<string, (body: Record<string, unknown>) => [number, unknown]>) {
  const calls: Call[] = [];
  spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, headers: new Headers(init?.headers), body });
    const key = url.startsWith("https://rpc.near.test") ? "rpc" : new URL(url).pathname;
    const answer = answers[key];
    if (!answer) throw new Error(`unexpected fetch ${url}`);
    const [status, json] = answer(body ?? {});
    return Response.json(json, { status });
  }) as typeof fetch);
  return calls;
}

/** A 1Click quote answer echoing the request, as the real API does (shapes from a live no-money run). */
const quoteAnswer =
  (quote: Record<string, unknown> = {}) =>
  (body: Record<string, unknown>): [number, unknown] => [
    201,
    {
      timestamp: "2026-11-30T10:00:00.000Z",
      signature: "ed25519:sig",
      quoteRequest: body,
      quote: {
        amountIn: body.amount,
        amountInUsd: "4.99",
        minAmountIn: body.amount,
        amountOut: "6897",
        amountOutUsd: "4.10",
        minAmountOut: "6828",
        timeEstimate: 455,
        refundFee: "0",
        withdrawFee: "1500",
        ...(body.dry ? {} : { depositAddress: DEPOSIT, deadline: "2026-12-03T10:10:00.000Z" }),
        ...quote,
      },
    },
  ];

/** A claim order as 1Click echoes it back in a status. */
const CLAIM_REQUEST = {
  dry: false,
  originAsset: BTC.assetId,
  destinationAsset: BTC.assetId,
  depositType: "INTENTS",
  refundType: "INTENTS",
  refundTo: ACCOUNT,
  recipient: BTC_ADDRESS,
  amount: "8397",
  deadline: "2026-11-30T10:10:00.000Z",
};
const statusAnswer = (request: Record<string, unknown>) => (): [number, unknown] => [
  200,
  { status: "PENDING_DEPOSIT", updatedAt: "2026-11-30T10:00:00.000Z", quoteResponse: quoteAnswer()(request)[1], swapDetails: {} },
];

const payload = JSON.stringify({
  verifying_contract: "intents.near",
  signer_id: ACCOUNT,
  deadline: "2026-12-03T10:10:00.000Z",
  nonce: "Vij2xgAlKBKzALHCk/ez7RjSR54LWd1x8w4uood28Xo=",
  intents: [{ intent: "transfer", receiver_id: DEPOSIT, tokens: { [BTC.assetId]: "8397" } }],
});

const get = (path: string) => createApp().request(path);
const post = (path: string, body: unknown) =>
  createApp().request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const errorOf = async (response: Response) => ({ status: response.status, ...((await response.json()) as { error: ApiErrorBody }).error });

const CLAIM = { account: ACCOUNT, from: BTC.assetId, to: BTC.assetId, amount: "8397", recipient: BTC_ADDRESS };

describe("toClaimRequest", () => {
  const input = { account: ACCOUNT, from: BTC, to: USDC, amount: 8397n };

  test("pays from the refund account, refunds back into it, carries no fee of ours", () => {
    stubEnv();
    expect(toClaimRequest(input, true, NOW)).toEqual({
      dry: true,
      swapType: "EXACT_INPUT",
      slippageTolerance: 100,
      originAsset: BTC.assetId,
      depositType: "INTENTS",
      destinationAsset: USDC.assetId,
      amount: "8397",
      refundTo: ACCOUNT,
      refundType: "INTENTS",
      recipient: "So11111111111111111111111111111111111111112",
      recipientType: "DESTINATION_CHAIN",
      deadline: "2026-11-30T10:10:00.000Z",
    });
  });

  test("a firm claim goes to the given address and lets solvers compete", () => {
    stubEnv();
    expect(toClaimRequest({ ...input, recipient: SOL_ADDRESS }, false, NOW)).toMatchObject({ dry: false, recipient: SOL_ADDRESS, quoteWaitingTimeMs: 3000 });
  });
});

describe("explainClaim", () => {
  const said = (message: string) => explainClaim(new OneClickRefusal(400, message), { account: ACCOUNT, from: BTC, to: BTC, amount: 1000n });

  test("a bridge minimum points to another token; a bad address to the field", () => {
    expect(said("Amount is too low for bridge, try at least 2223")).toMatchObject({
      code: "invalid_request",
      field: "amount",
      message: "This is less than the smallest amount Bitcoin can receive.",
    });
    expect(said("recipient is not valid")).toMatchObject({ field: "recipient", message: "Enter a valid Bitcoin address." });
    expect(said("No liquidity available")).toMatchObject({ code: "not_found" });
  });
});

describe("claim routes", () => {
  test("the balance is read from intents.near with a view call", async () => {
    stubEnv();
    stubCatalog();
    const calls = stubFetch({ rpc: () => [200, { jsonrpc: "2.0", id: "balance", result: { result: [...Buffer.from('["8397"]')], logs: [] } }] });
    const response = await get(`/claim/balance?account=${ACCOUNT}&asset=${encodeURIComponent(BTC.assetId)}`);
    expect((await response.json()) as ClaimBalance).toEqual({ balance: { token: BTC, amount: "8397" } });
    const params = calls[0]?.body?.params as Record<string, string>;
    expect(params).toMatchObject({ request_type: "call_function", account_id: "intents.near", method_name: "mt_batch_balance_of" });
    expect(JSON.parse(Buffer.from(params.args_base64 ?? "", "base64").toString())).toEqual({ account_id: ACCOUNT, token_ids: [BTC.assetId] });
  });

  test("a balance for anything but a refund account is refused; an RPC error is unavailable", async () => {
    stubEnv();
    stubCatalog();
    expect((await get(`/claim/balance?account=alice.near&asset=${BTC.assetId}`)).status).toBe(400);
    stubFetch({ rpc: () => [200, { jsonrpc: "2.0", error: { message: "boom" } }] });
    expect(await errorOf(await get(`/claim/balance?account=${ACCOUNT}&asset=${BTC.assetId}`))).toMatchObject({ status: 503, code: "unavailable" });
  });

  test("a claim price is a dry INTENTS quote with the partner key, our fee at 0", async () => {
    stubEnv();
    stubCatalog();
    const calls = stubFetch({ "/v0/quote": quoteAnswer() });
    const quote = (await (await post("/claim/quote", { ...CLAIM, recipient: undefined })).json()) as Quote;
    expect(quote).toMatchObject({ receive: { token: BTC, amount: "6897" }, deliveryFee: { token: BTC, amount: "1500" }, feeBps: 0 });
    expect(calls[0]?.headers.get("x-api-key")).toBe("partner-key");
    expect(calls[0]?.body).toMatchObject({
      dry: true,
      depositType: "INTENTS",
      refundType: "INTENTS",
      refundTo: ACCOUNT,
      recipient: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
    });
  });

  test("a claim under the bridge minimum says so on the amount", async () => {
    stubEnv();
    stubCatalog();
    stubFetch({ "/v0/quote": () => [400, { message: "Amount is too low for bridge, try at least 2223" }] });
    expect(await errorOf(await post("/claim/quote", CLAIM))).toMatchObject({ status: 400, field: "amount" });
  });

  test("a claim is a firm order plus the transfer to sign, which the server doesn't sign", async () => {
    stubEnv();
    stubCatalog();
    sanctions.setSanctioned([SANCTIONED]);
    const calls = stubFetch({
      "/v0/quote": quoteAnswer(),
      "/v0/generate-intent": () => [201, { intent: { standard: "raw_ed25519", payload }, correlationId: "c" }],
    });
    const claim = (await (await post("/claim", CLAIM)).json()) as Claim;
    expect(claim.intent).toEqual({ standard: "raw_ed25519", payload });
    expect(claim.order).toMatchObject({ recipient: BTC_ADDRESS, refundTo: ACCOUNT, refundType: "intents", feeBps: 0, deposit: { address: DEPOSIT } });
    expect(calls.map((c) => c.body)).toMatchObject([
      { dry: false, amount: "8397", recipient: BTC_ADDRESS },
      { type: "swap_transfer", standard: "raw_ed25519", signerId: ACCOUNT, depositAddress: DEPOSIT },
    ]);
  });

  test("a claim to a sanctioned address or a wrong-chain address goes nowhere", async () => {
    stubEnv();
    stubCatalog();
    sanctions.setSanctioned([SANCTIONED]);
    const fetching = spyOn(globalThis, "fetch");
    expect(await errorOf(await post("/claim", { ...CLAIM, to: BASE_USDC.assetId, recipient: SANCTIONED }))).toMatchObject({ status: 403, code: "restricted" });
    expect(await errorOf(await post("/claim", { ...CLAIM, recipient: SOL_ADDRESS }))).toMatchObject({ status: 400, field: "recipient" });
    expect(fetching).not.toHaveBeenCalled();
  });

  test("a signed claim is relayed as is; a refusal reads as one", async () => {
    stubEnv();
    sanctions.setSanctioned([SANCTIONED]);
    const signed = { standard: "raw_ed25519", payload, public_key: `ed25519:${"A".repeat(44)}`, signature: `ed25519:${"B".repeat(88)}` };
    const claimRequest = { ...CLAIM_REQUEST, recipient: BTC_ADDRESS };
    const calls = stubFetch({ "/v0/status": statusAnswer(claimRequest), "/v0/submit-intent": () => [201, { intentHash: "hash1", correlationId: "c" }] });
    expect(await (await post("/claim/submit", { signed })).json()).toEqual({ intentHash: "hash1" });
    expect(calls[0]?.url).toContain(`depositAddress=${DEPOSIT}`);
    expect(calls[1]?.body).toEqual({ type: "swap_transfer", signedData: signed });

    mock.restore();
    stubEnv();
    stubFetch({ "/v0/status": statusAnswer(claimRequest), "/v0/submit-intent": () => [400, { message: "Signed intent simulation failed" }] });
    expect(await errorOf(await post("/claim/submit", { signed }))).toMatchObject({ status: 400, code: "invalid_request" });
    expect((await post("/claim/submit", { signed: { ...signed, signature: "nope" } })).status).toBe(400);
  });

  test("only claims are relayed: an ordinary order, another account's or a sanctioned recipient is refused", async () => {
    stubEnv();
    sanctions.setSanctioned([SANCTIONED]);
    const signed = { standard: "raw_ed25519", payload, public_key: `ed25519:${"A".repeat(44)}`, signature: `ed25519:${"B".repeat(88)}` };
    const refused = async (request: Record<string, unknown>) => {
      mock.restore();
      stubEnv();
      const calls = stubFetch({ "/v0/status": statusAnswer(request) });
      const answer = await errorOf(await post("/claim/submit", { signed }));
      expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/v0/status"]);
      return answer;
    };
    expect(await refused({ ...CLAIM_REQUEST, depositType: "ORIGIN_CHAIN" })).toMatchObject({ status: 400, message: "This isn't a refund claim." });
    expect(await refused({ ...CLAIM_REQUEST, refundTo: "a".repeat(64) })).toMatchObject({ status: 400 });
    expect(await refused({ ...CLAIM_REQUEST, recipient: SANCTIONED })).toMatchObject({ status: 403, code: "restricted" });
    const notJson = await post("/claim/submit", { signed: { ...signed, payload: "{" } });
    expect(await errorOf(notJson)).toMatchObject({ status: 400, message: "This isn't a refund claim." });
  });
});

describe("orders with a refund key", () => {
  const ORDER = { from: SOL.assetId, to: BASE_USDC.assetId, amount: "100000000", recipient: "0x0000000000000000000000000000000000000002" };

  test("refund into the key's NEAR Intents account", async () => {
    stubEnv();
    stubCatalog();
    sanctions.setSanctioned([SANCTIONED]);
    const calls = stubFetch({ "/v0/quote": quoteAnswer() });
    const order = (await (await post("/order", { ...ORDER, refundTo: ACCOUNT, refundType: "intents" })).json()) as Order;
    expect(calls[0]?.body).toMatchObject({ depositType: "ORIGIN_CHAIN", refundType: "INTENTS", refundTo: ACCOUNT });
    expect(order).toMatchObject({ refundTo: ACCOUNT, refundType: "intents" });
  });

  test("a wallet refund stays on the origin chain; bad refund targets and Hyperliquid keys are refused", async () => {
    stubEnv();
    stubCatalog();
    sanctions.setSanctioned([SANCTIONED]);
    const calls = stubFetch({ "/v0/quote": quoteAnswer() });
    expect(((await (await post("/order", { ...ORDER, refundTo: SOL_ADDRESS })).json()) as Order).refundType).toBe("origin_chain");
    expect(calls[0]?.body).toMatchObject({ refundType: "ORIGIN_CHAIN", refundTo: SOL_ADDRESS });
    expect((await post("/order", { ...ORDER, refundTo: SOL_ADDRESS, refundType: "intents" })).status).toBe(400);
    expect((await post("/order", { ...ORDER, refundTo: ACCOUNT, refundType: "origin_chain" })).status).toBe(400);
    const hype = await post("/order", { ...ORDER, from: HYPE_USDC.assetId, refundTo: ACCOUNT, refundType: "intents" });
    expect(await errorOf(hype)).toMatchObject({ status: 400, message: expect.stringContaining("only be refunded on Hyperliquid") });
    expect(calls).toHaveLength(1);
  });
});
