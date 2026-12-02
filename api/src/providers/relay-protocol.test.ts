import { describe, expect, test } from "bun:test";
import { BASE_USDC, ETH, ETH_USDC, EVM, SOL, SOLANA, USDC, v2, v3 } from "./fixtures/relay";
import { checkQuote, protocolOrderId } from "./relay-protocol";

const FIXTURES = ["wallet-base-usdc-to-sol-usdc", "deposit-eth-to-sol", "wallet-eth-to-sol", "wallet-arb-usdc-to-eth-usdc", "wallet-sol-usdc-to-base-usdc"];

describe("protocolOrderId", () => {
  test.each(FIXTURES)("recomputes Relay's order id (%s)", async (name) => {
    const { order } = await v2(name);
    expect(order).not.toBeNull();
    if (order) expect(protocolOrderId(order.data)).toBe(order.id as `0x${string}`);
  });

  test("any change to the order changes its id", async () => {
    const { order } = await v2("wallet-base-usdc-to-sol-usdc");
    if (!order) throw new Error("no order");
    const payment = order.data.output.payments[0];
    if (!payment) throw new Error("no payment");
    payment.minimumAmount = "1";
    expect(protocolOrderId(order.data)).not.toBe(order.id as `0x${string}`);
  });
});

describe("checkQuote", () => {
  const base = { from: BASE_USDC, to: USDC, amount: 100_000_000n, recipient: SOLANA, refundTo: EVM };

  test("passes the swap we asked for, in either API version, and returns its order", async () => {
    for (const quote of [await v2("wallet-base-usdc-to-sol-usdc"), await v3("wallet-base-usdc-to-sol-usdc")])
      expect(checkQuote(quote, base)?.id).toBe("0xd96fd219e1564789a936c81d9b8bfcc8e8251900bc894c784fc1012037ba827a");
  });

  test("refuses another recipient, token, amount or refund address", async () => {
    const quote = await v2("wallet-base-usdc-to-sol-usdc");
    expect(() => checkQuote(quote, { ...base, recipient: "Recipient1111111111111111111111111111111111" })).toThrow("didn't pass Lune's checks");
    expect(() => checkQuote(quote, { ...base, to: SOL })).toThrow("didn't pass Lune's checks");
    expect(() => checkQuote(quote, { ...base, from: ETH_USDC })).toThrow("didn't pass Lune's checks");
    expect(() => checkQuote(quote, { ...base, amount: 99_000_000n })).toThrow("didn't pass Lune's checks");
    expect(() => checkQuote(quote, { ...base, refundTo: "0x0000000000000000000000000000000000000002" })).toThrow("didn't pass Lune's checks");
  });

  test("refuses an order that doesn't hash to its id, or pays someone else", async () => {
    const quote = await v2("wallet-base-usdc-to-sol-usdc");
    const payment = quote.order?.data.output.payments[0];
    if (!payment) throw new Error("no payment");
    payment.recipient = "Attacker11111111111111111111111111111111111";
    expect(() => checkQuote(quote, base)).toThrow("didn't pass Lune's checks");
  });

  test("a cross-chain quote without its order is refused, unless it's a deposit address's", async () => {
    const quote = { ...(await v2("deposit-eth-to-sol")), order: null };
    const deposit = { from: ETH, to: SOL, amount: 100_000_000_000_000_000n, recipient: SOLANA, refundTo: EVM };
    expect(() => checkQuote(quote, deposit)).toThrow("didn't pass Lune's checks");
    expect(checkQuote(quote, { ...deposit, orderOptional: true })).toBeNull();
  });
});
