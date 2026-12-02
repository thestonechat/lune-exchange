import { expect, test } from "bun:test";
import { EVM_WALLETS, notInstalled, SOLANA_WALLETS } from "./wallet-catalog";

test("suggests only the wallets not in the browser, matched by name or by EIP-6963 rdns", () => {
  const names = (list: { name: string }[]) => list.map((w) => w.name);
  expect(names(notInstalled(SOLANA_WALLETS, []))).toEqual(["Phantom", "Solflare", "Backpack"]);
  expect(names(notInstalled(SOLANA_WALLETS, [{ name: "Phantom" }, { name: "backpack" }]))).toEqual(["Solflare"]);
  expect(
    names(
      notInstalled(EVM_WALLETS, [
        { name: "MetaMask Flask", rdns: "io.metamask" },
        { name: "Coinbase Wallet", rdns: null },
      ]),
    ),
  ).toEqual(["Rabby"]);
});

test("the MetaMask app link carries host, path and query, never the fragment", () => {
  const metamask = EVM_WALLETS.find((w) => w.name === "MetaMask");
  const page = { url: "https://example.com/?order=0xabc", origin: "https://example.com", host: "example.com/?order=0xabc" };
  expect(metamask?.open?.(page)).toBe("https://metamask.app.link/dapp/example.com/?order=0xabc");
  const phantom = SOLANA_WALLETS.find((w) => w.name === "Phantom");
  expect(phantom?.open?.(page)).toBe("https://phantom.app/ul/browse/https%3A%2F%2Fexample.com%2F%3Forder%3D0xabc?ref=https%3A%2F%2Fexample.com");
});
