import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { CHAINS } from "@lune-exchange/shared/chains";
import type { OrderStatus } from "@lune-exchange/shared/contracts/quote";
import { token } from "@lune-exchange/shared/fixtures";
import { depositTransaction, erc20Transfer, evmChainOf, NETWORKS, toQuantity } from "./evm";
import { nearIntents } from "./providers/near-intents";
import * as sanctions from "./sanctions";
import { evmDeposit } from "./swaps";

afterEach(() => mock.restore());

const PAYER = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";
const DEPOSIT = "0x2Cf1E1A7C3D5bF0e4B7aF1D9e2b3C4d5E6f70819";
const USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const order = (send: ReturnType<typeof token>, amount: string, address = DEPOSIT) => ({
  send: { token: send, amount },
  deposit: { address, memo: null, deadline: "2026-11-30T10:30:00.000Z" },
});

describe("toQuantity", () => {
  test("hex without leading zeros, 0x0 for zero", () => {
    expect(toQuantity(0n)).toBe("0x0");
    expect(toQuantity(1n)).toBe("0x1");
    expect(toQuantity(255n)).toBe("0xff");
    expect(toQuantity(10n ** 18n)).toBe("0xde0b6b3a7640000");
    expect(toQuantity(2n ** 256n - 1n)).toBe(`0x${"f".repeat(64)}`);
  });
  test("refuses what no uint256 holds", () => {
    expect(() => toQuantity(-1n)).toThrow(RangeError);
    expect(() => toQuantity(2n ** 256n)).toThrow(RangeError);
  });
});

describe("erc20Transfer", () => {
  test("selector, then the address and the amount as 32-byte words", () => {
    expect(erc20Transfer(DEPOSIT, 25_000_000n)).toBe(`0xa9059cbb${"0".repeat(24)}2cf1e1a7c3d5bf0e4b7af1d9e2b3c4d5e6f70819${"0".repeat(57)}17d7840`);
    const data = erc20Transfer(DEPOSIT, 2n ** 256n - 1n);
    expect(data).toHaveLength(2 + 8 + 64 * 2);
    expect(data.endsWith("f".repeat(64))).toBe(true);
  });
  test("refuses a bad address or amount", () => {
    expect(() => erc20Transfer("0x1234", 1n)).toThrow("not an EVM address");
    expect(() => erc20Transfer(DEPOSIT, 0n)).toThrow("can't be sent");
    expect(() => erc20Transfer(DEPOSIT, 2n ** 256n)).toThrow("can't be sent");
  });
});

describe("depositTransaction", () => {
  test("the native coin: the exact value to the deposit address, no data", () => {
    expect(depositTransaction(order(token("ETH", "base", 18), "1500000000000000000"), PAYER, "0x2105")).toEqual({
      from: PAYER,
      to: DEPOSIT,
      value: "0x14d1120d7b160000",
      chainId: "0x2105",
    });
  });
  test("an ERC-20: a transfer call on the token contract, no value", () => {
    const usdc = token("USDC", "base", 6, { contract: USDC_BASE });
    expect(depositTransaction(order(usdc, "25000000"), PAYER, "0x2105")).toEqual({
      from: PAYER,
      to: USDC_BASE,
      value: "0x0",
      data: erc20Transfer(DEPOSIT, 25_000_000n),
      chainId: "0x2105",
    });
  });
  test("refuses a deposit address or contract that isn't EVM", () => {
    expect(() => depositTransaction(order(token("ETH", "eth", 18), "1", "So11111111111111111111111111111111111111112"), PAYER, "0x1")).toThrow(
      "not an EVM deposit address",
    );
    expect(() => depositTransaction(order(token("X", "eth", 18, { contract: "nope" }), "1"), PAYER, "0x1")).toThrow("not an EVM token");
  });
});

describe("evmChainOf", () => {
  test("every chain with an EVM chain id can be added to a wallet, and only those", () => {
    for (const [id, info] of Object.entries(CHAINS)) expect(!!evmChainOf(id)).toBe(info.evmChainId !== undefined);
    for (const id of Object.keys(NETWORKS)) expect(CHAINS[id]?.evmChainId).toBeNumber();
  });
  test("in EIP-3085's shape, the id in hex", () => {
    expect(evmChainOf("base")).toEqual({
      chainId: "0x2105",
      chainName: "Base",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: ["https://mainnet.base.org"],
      blockExplorerUrls: ["https://basescan.org"],
    });
    expect(evmChainOf("sol")).toBeNull();
    expect(evmChainOf("hypercore")).toBeNull();
  });
});

describe("buildEvmDeposit", () => {
  const SANCTIONED = "0x1CAb8177ACe78b1B6B1c393371F4f2dCAE40CbEB";
  const usdc = token("USDC", "base", 6, { contract: USDC_BASE });
  const stubStatus = (extra: Partial<OrderStatus["order"]> = {}, state: OrderStatus["state"] = "awaiting_deposit") =>
    spyOn(nearIntents, "status").mockResolvedValue({
      state,
      order: {
        ...order(usdc, "25000000"),
        deposit: { address: DEPOSIT, memo: null, deadline: new Date(Date.now() + 600_000).toISOString() },
        recipient: PAYER,
        refundTo: PAYER,
        ...extra,
      },
    } as OrderStatus);

  test("reads the order and pins the transfer to its chain", async () => {
    sanctions.setSanctioned([SANCTIONED]);
    stubStatus();
    const built = await evmDeposit(DEPOSIT, PAYER);
    expect(built.chain).toEqual(evmChainOf("base") as NonNullable<ReturnType<typeof evmChainOf>>);
    expect(built.transaction).toEqual({ from: PAYER, to: USDC_BASE, value: "0x0", data: erc20Transfer(DEPOSIT, 25_000_000n), chainId: "0x2105" });
  });

  test("refuses an order whose own addresses are sanctioned, or one no longer waiting", async () => {
    sanctions.setSanctioned([SANCTIONED]);
    stubStatus({ recipient: SANCTIONED.toLowerCase() });
    await expect(evmDeposit(DEPOSIT, PAYER)).rejects.toMatchObject({ code: "restricted" });
    mock.restore();
    stubStatus({}, "processing");
    await expect(evmDeposit(DEPOSIT, PAYER)).rejects.toThrow("no longer takes deposits");
  });
});
