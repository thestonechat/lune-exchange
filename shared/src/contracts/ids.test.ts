import { expect, test } from "bun:test";
import { orderIdOf, parseOrderId } from "./quote";
import { parseWalletSwapId, walletSwapIdOf } from "./wallet";

test("order ids carry their provider; a bare id is a NEAR Intents deposit address (older links)", () => {
  expect(parseOrderId(orderIdOf("relay", "abc.def"))).toEqual({ provider: "relay", id: "abc.def" });
  expect(parseOrderId(orderIdOf("near-intents", "0x2D6d"))).toEqual({ provider: "near-intents", id: "0x2D6d" });
  expect(parseOrderId("0x2D6d")).toEqual({ provider: "near-intents", id: "0x2D6d" });
  // A NEAR account or an unknown prefix is still a bare 1Click id.
  expect(parseOrderId("bitcoincash:qq")).toEqual({ provider: "near-intents", id: "bitcoincash:qq" });
});

test("wallet swap ids are provider, chain and reference", () => {
  expect(parseWalletSwapId(walletSwapIdOf("kyber", "eth", "0xabc"))).toEqual({ provider: "kyber", chain: "eth", ref: "0xabc" });
  expect(parseWalletSwapId("kyber:eth")).toBeNull();
  expect(parseWalletSwapId("near-intents:eth:0xabc")).toBeNull();
  expect(parseWalletSwapId("kyber:eth:0xabc:extra")).toBeNull();
});
