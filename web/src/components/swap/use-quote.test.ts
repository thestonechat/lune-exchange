import { expect, test } from "bun:test";
import { quote, SOL, USDC } from "@lune-exchange/shared/fixtures";
import { needsWallet } from "./use-quote";

const relay = quote([SOL, "1000000000"], [USDC, "139800000"], { provider: "relay" });
const jupiter = quote([SOL, "1000000000"], [USDC, "139900000"], { provider: "jupiter", flow: "wallet" });

test("a wallet route is one the connected wallet signs", () => {
  expect(needsWallet(jupiter)).toBe(true);
  expect(needsWallet(relay)).toBe(false);
});
