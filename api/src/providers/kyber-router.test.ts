import { describe, expect, test } from "bun:test";
import { token } from "@lune-exchange/shared/fixtures";
import { decodeFunctionData, encodeFunctionData, type Hex } from "viem";
import { ApiFailure } from "../http";
import build from "./fixtures/kyber/build-eth-eth-usdc.json";
import receipt from "./fixtures/kyber/receipt-base-eth-usdc.json";
import { checkSwapData, type ExpectedSwap, NATIVE, routerAbi, swappedIn } from "./kyber-router";

const OWNER = "0xAc996311c41FFCdA956c6D0A6aF0947Fd46D97CD";
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const FEE = { bps: 5, wallet: "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3" };
const OTHER = "0x0000000000000000000000000000000000000002";

/** The real ETH → USDC build (0.03 ETH, 50 bps slippage, our 5 bps fee) and what it must match. */
const data = build.data.data as Hex;
const expected: ExpectedSwap = { srcToken: NATIVE, dstToken: USDC, recipient: OWNER, amount: 30_000_000_000_000_000n, minReturn: 49_551_042n, fee: FEE };

/** The same calldata with `desc` changed. */
function withDesc(change: Record<string, unknown>): string {
  const call = decodeFunctionData({ abi: routerAbi, data });
  if (call.functionName !== "swap") throw new Error("fixture is a swap");
  const [execution] = call.args;
  return encodeFunctionData({ abi: routerAbi, functionName: "swap", args: [{ ...execution, desc: { ...execution.desc, ...change } }] });
}

const refuses = (calldata: string, want: ExpectedSwap = expected) => {
  expect(() => checkSwapData(calldata, want)).toThrow(ApiFailure);
};

describe("checkSwapData", () => {
  test("passes the real build and returns the router's floor (net of our fee)", () => {
    expect(checkSwapData(data, expected)).toBe(49_551_042n);
  });

  test("refuses another token in or out, another recipient or amount", () => {
    refuses(withDesc({ srcToken: USDC }));
    refuses(withDesc({ dstToken: OTHER }));
    refuses(withDesc({ dstReceiver: OTHER }));
    refuses(withDesc({ dstReceiver: "0x0000000000000000000000000000000000000000" }));
    refuses(withDesc({ amount: 1n }));
    refuses(data, { ...expected, recipient: OTHER });
  });

  test("refuses a floor below ours, a zero floor, a partial fill or extra native coin", () => {
    refuses(withDesc({ minReturnAmount: 49_551_041n }));
    refuses(withDesc({ minReturnAmount: 0n }), { ...expected, minReturn: 0n });
    refuses(withDesc({ flags: 0x2c1n }));
    refuses(withDesc({ flags: 0x2c2n }));
  });

  test("refuses a fee to anyone else, of another size, on the input, or a fee we didn't ask for", () => {
    refuses(withDesc({ feeReceivers: [OTHER] }));
    refuses(withDesc({ feeReceivers: [FEE.wallet, OTHER], feeAmounts: [5n, 5n] }));
    refuses(withDesc({ feeAmounts: [10n] }));
    refuses(withDesc({ flags: 0x280n }));
    refuses(data, { ...expected, fee: null });
    refuses(withDesc({ feeReceivers: [], feeAmounts: [] }));
    expect(checkSwapData(withDesc({ feeReceivers: [], feeAmounts: [], flags: 0x200n }), { ...expected, fee: null })).toBe(49_551_042n);
  });

  test("refuses calldata that isn't a router swap", () => {
    refuses("0xa9059cbb");
    refuses(`0x${data.slice(10)}`);
  });
});

describe("swappedIn", () => {
  // A real ETH → USDC swap on Base through the router (inside another app's transaction).
  const ETH = token("ETH", "base", 18, { assetId: "nep141:base.omft.near" });
  const BASE_USDC = token("USDC", "base", 6, { contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" });
  const logs = receipt.logs as { address: Hex; topics: Hex[]; data: Hex }[];
  const tokenOf = (address: string) => [ETH, BASE_USDC].find((t) => (t.contract ?? NATIVE).toLowerCase() === address.toLowerCase()) ?? null;

  test("reads what the router took and delivered", () => {
    expect(swappedIn(logs, tokenOf)).toEqual({
      sent: { token: ETH, amount: "8789440000000000" },
      received: { token: BASE_USDC, amount: "14467599" },
      recipient: expect.stringMatching(/^0x[0-9a-fA-F]{40}$/),
    });
  });

  test("an unknown token is null; no router event is nothing", () => {
    expect(swappedIn(logs, (a) => (a.toLowerCase() === NATIVE.toLowerCase() ? null : tokenOf(a)))).toEqual({
      sent: null,
      received: { token: BASE_USDC, amount: "14467599" },
      recipient: expect.any(String),
    });
    expect(swappedIn(logs.slice(0, 20), tokenOf)).toEqual({ sent: null, received: null });
  });
});
