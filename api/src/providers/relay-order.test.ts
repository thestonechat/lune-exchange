import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Quote } from "@lune-exchange/shared/contracts/quote";
import { Keypair } from "@solana/web3.js";
import * as catalog from "../catalog";
import { ETH, EVM, raw, SOL, SOLANA, stubEnv, v2, v3 } from "./fixtures/relay";
import { checkRefundTo, depositAddressOf, readOrder, toOrder, toOrderStatus } from "./relay-order";
import { toQuote } from "./relay-quote";
import { fromIntentStatus, fromRequests, type Live } from "./relay-status";

afterEach(() => mock.restore());

const NOW = Date.parse("2026-11-30T15:00:00.000Z");
const DEPOSIT = "0xd1D2f560e267f2e8EaB4da761f72b52fFeE47927";
const REQUEST = "0x17960389810a000fd1ac33d735b85b00921e56346644d5259ad24c7f5884a2be";
const input = { from: ETH, to: SOL, amount: 10n ** 17n, recipient: SOLANA, refundTo: EVM, refundType: "origin_chain" as const };

describe("checkRefundTo", () => {
  test("takes a wallet on the origin chain only", () => {
    expect(() => checkRefundTo(input)).not.toThrow();
    expect(() => checkRefundTo({ from: SOL, refundTo: Keypair.generate().publicKey.toBase58(), refundType: "origin_chain" })).not.toThrow();
    for (const refundTo of [
      "0x0000000000000000000000000000000000000000", // Relay's "refund to sender"
      "0x0000000000000000000000000000000000000001", // our placeholder
      "0xac996311c41ffcda956c6d0a6af0947fd46d97cD", // a bad checksum
      SOLANA, // another chain
    ])
      expect(() => checkRefundTo({ ...input, refundTo })).toThrow("can only be refunded");
    expect(() => checkRefundTo({ ...input, refundType: "intents" })).toThrow("can only be refunded");
    expect(() => checkRefundTo({ from: SOL, refundTo: "11111111111111111111111111111111", refundType: "origin_chain" })).toThrow("can only be refunded");
  });
});

describe("depositAddressOf", () => {
  test("reads the strict address from either API version", async () => {
    expect(depositAddressOf(await v2("deposit-eth-to-sol"), input)).toBe(DEPOSIT);
    expect(depositAddressOf(await v3("deposit-eth-to-sol"), input)).toBe(DEPOSIT);
  });

  test("refuses another recipient, token, amount or refund address", async () => {
    const quote = await v2("deposit-eth-to-sol");
    expect(() => depositAddressOf(quote, { ...input, recipient: Keypair.generate().publicKey.toBase58() })).toThrow("didn't pass Lune's checks");
    expect(() => depositAddressOf(quote, { ...input, to: ETH })).toThrow("didn't pass Lune's checks");
    expect(() => depositAddressOf(quote, { ...input, amount: 1n })).toThrow("didn't pass Lune's checks");
    expect(() => depositAddressOf(quote, { ...input, refundTo: "0x0000000000000000000000000000000000000002" })).toThrow("didn't pass Lune's checks");
  });

  test("refuses a step that isn't a plain transfer of the amount to the address, on our chain", async () => {
    const alter = async (change: (data: Record<string, unknown>) => void) => {
      const quote = await v2("deposit-eth-to-sol");
      change(quote.steps[0]?.data as Record<string, unknown>);
      return quote;
    };
    const altered = [
      await alter((d) => (d.chainId = 8453)),
      await alter((d) => (d.value = "1")),
      await alter((d) => (d.data = "0xa9059cbb")),
      await alter((d) => (d.to = EVM)),
    ];
    for (const quote of altered) expect(() => depositAddressOf(quote, input)).toThrow("didn't pass Lune's checks");
    const open = await v3("deposit-eth-to-sol");
    if (open.steps[0]) open.steps[0].depositAddress = null;
    expect(() => depositAddressOf(open, input)).toThrow("didn't pass Lune's checks");
  });
});

describe("order links", () => {
  const quoteOf = async (): Promise<Quote> => toQuote(await v2("deposit-eth-to-sol"), input, "deposit", new Date(NOW));

  test("the id carries the order, signed, and reads back as the same order", async () => {
    stubEnv();
    spyOn(catalog, "tokenById").mockImplementation(async (id) => (id === ETH.assetId ? ETH : SOL));
    const order = toOrder(await quoteOf(), DEPOSIT, REQUEST, input, NOW);
    expect(order).toMatchObject({
      provider: "relay",
      deposit: { address: DEPOSIT, memo: null, deadline: "2026-11-30T15:30:00.000Z" },
      recipient: SOLANA,
      refundTo: EVM,
      refundType: "origin_chain",
      signature: REQUEST,
    });
    expect(order.id.startsWith("relay:")).toBe(true);
    expect(order.id.length).toBeLessThan(1024);
    expect((await readOrder(order.id.slice("relay:".length))).order).toEqual(order);
  });

  test("an altered link is not found", async () => {
    stubEnv();
    const order = toOrder(await quoteOf(), DEPOSIT, REQUEST, input, NOW);
    const [body, mac] = order.id.slice("relay:".length).split(".") as [string, string];
    const forged = Buffer.from(Buffer.from(body, "base64url").toString().replace(DEPOSIT, EVM)).toString("base64url");
    await expect(readOrder(`${forged}.${mac}`)).rejects.toThrow("We can't find this swap");
  });
});

describe("toOrderStatus", () => {
  const status = async (live: Live | null) => {
    stubEnv();
    const order = toOrder(toQuote(await v2("deposit-eth-to-sol"), input, "deposit", new Date(NOW)), DEPOSIT, REQUEST, input, NOW);
    return toOrderStatus(order, REQUEST, live, NOW);
  };
  // biome-ignore lint/suspicious/noExplicitAny: fixtures are checked by the schema inside fromIntentStatus' caller
  const intent = async (name: string) => fromIntentStatus((await raw(`status-${name}`)) as any);

  test.each([
    ["waiting", "awaiting_deposit"],
    ["pending", "processing"],
    ["success", "success"],
    ["refund", "refunded"],
  ])("Relay's %s is %s", async (name, state) => {
    expect((await status(await intent(name))).state).toBe(state as never);
  });

  test("a same-chain failure stays failed; nothing seen is still awaiting the deposit", async () => {
    expect((await status(await intent("failure-same-chain"))).state).toBe("failed");
    expect((await status(null)).state).toBe("awaiting_deposit");
  });

  test("transactions link to their chain's explorer, the order to Relay's", async () => {
    const result = await status(await intent("refund"));
    expect(result.explorerUrl).toBe(`https://relay.link/transaction/${REQUEST}`);
    expect(result.depositTxs[0]?.url).toStartWith("https://solscan.io/tx/");
    expect(result.deliveryTxs[0]?.url).toStartWith("https://solscan.io/tx/");
  });

  test("with the API key, the deposit address's request gives the amounts", async () => {
    // biome-ignore lint/suspicious/noExplicitAny: a trimmed docs example, read as the client reads it
    const live = fromRequests(((await raw("requests-v3-success")) as any).requests);
    expect(live).toMatchObject({
      status: "success",
      deposited: "116760581",
      delivered: "11629322800",
      recipient: "0xc1D5041826d883895E1787543336f7d7BC8CCe93",
    });
    const result = await status(live);
    expect(result.deposited?.amount).toBe("116760581");
    expect(result.depositTxs[0]?.url).toBe("https://basescan.org/tx/0x8c283eea70d3d96e9d4443067184574c856cc9c9bab80b30b92383a6ac45270f");
  });
});
