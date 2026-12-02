import { describe, expect, test } from "bun:test";
import type { EvmChain } from "@lune-exchange/shared/contracts/wallet";
import { accountsOf, type Eip1193Provider, type EvmWallet, ensureChain, errorCode, sendTransaction, waitForReceipt, watchEvmWallets } from "./eip1193";

const BASE: EvmChain = {
  chainId: "0x2105",
  chainName: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://mainnet.base.org"],
  blockExplorerUrls: ["https://basescan.org"],
};
const ICON = "data:image/svg+xml;base64,PHN2Zy8+";

/** A provider that records every call and answers from `answers` (a function is called: it may throw, as a wallet error would). */
function stubProvider(answers: Record<string, unknown>) {
  const calls: { method: string; params?: readonly unknown[] }[] = [];
  const provider: Eip1193Provider = {
    request: async ({ method, params }) => {
      calls.push(params ? { method, params } : { method });
      const answer = answers[method];
      return typeof answer === "function" ? answer() : (answer ?? null);
    },
  };
  return { provider, calls };
}

/** Answers in turn, the last one again once they run out. */
const inTurn = (...answers: unknown[]) => {
  let i = 0;
  return () => {
    const answer = answers[Math.min(i++, answers.length - 1)];
    return typeof answer === "function" ? answer() : answer;
  };
};

const rpcError =
  (code: number, message = "error") =>
  () => {
    throw Object.assign(new Error(message), { code });
  };

function announce(target: EventTarget, info: Record<string, unknown>, provider: unknown = stubProvider({}).provider) {
  target.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info, provider } }));
}

describe("watchEvmWallets", () => {
  test("asks wallets to announce, and lists each once (a repeat replaces it), with inline icons only", () => {
    const page = new EventTarget() as EventTarget & { ethereum?: unknown };
    let asked = 0;
    page.addEventListener("eip6963:requestProvider", () => {
      asked++;
      announce(page, { uuid: "a", name: "MetaMask", icon: ICON, rdns: "io.metamask" });
    });
    const seen: EvmWallet[][] = [];
    const stop = watchEvmWallets(page, (wallets) => seen.push(wallets));
    expect(asked).toBe(1);

    announce(page, { uuid: "b", name: "Rabby", icon: "https://tracker.example/pixel.png", rdns: "io.rabby" });
    announce(page, { uuid: "c", name: "MetaMask", icon: ICON, rdns: "io.metamask" });
    announce(page, { uuid: "d", name: "No rdns", icon: ICON });
    announce(page, { uuid: "e", name: "", rdns: "x.empty" });
    announce(page, { uuid: "f", name: "No provider", rdns: "x.none" }, {});
    const last = seen.at(-1) ?? [];
    expect(last.map((w) => [w.id, w.name, w.icon])).toEqual([
      ["io.metamask", "MetaMask", ICON],
      ["io.rabby", "Rabby", null],
      ["d", "No rdns", ICON],
    ]);

    stop();
    announce(page, { uuid: "g", name: "Late", rdns: "x.late" });
    expect(seen.at(-1)).toBe(last);
  });

  test("with none announced, window.ethereum stands in, named by its flags; an announcement replaces it", () => {
    const page = Object.assign(new EventTarget(), { ethereum: { ...stubProvider({}).provider, isMetaMask: true, isRabby: true } });
    const seen: EvmWallet[][] = [];
    watchEvmWallets(page, (wallets) => seen.push(wallets));
    expect(seen.at(-1)?.map((w) => [w.id, w.name, w.rdns])).toEqual([["injected", "Rabby", null]]);
    announce(page, { uuid: "a", name: "Rabby Wallet", icon: ICON, rdns: "io.rabby" });
    expect(seen.at(-1)?.map((w) => w.id)).toEqual(["io.rabby"]);

    const bare = Object.assign(new EventTarget(), { ethereum: stubProvider({}).provider });
    watchEvmWallets(bare, (wallets) => seen.push(wallets));
    expect(seen.at(-1)?.map((w) => w.name)).toEqual(["Browser wallet"]);
    watchEvmWallets(new EventTarget(), (wallets) => seen.push(wallets));
    expect(seen.at(-1)).toEqual([]);
  });
});

describe("ensureChain", () => {
  test("already there: nothing to ask", async () => {
    const { provider, calls } = stubProvider({ eth_chainId: "0x2105" });
    await ensureChain(provider, BASE);
    expect(calls.map((c) => c.method)).toEqual(["eth_chainId"]);
  });

  test("elsewhere: switches, and checks it did", async () => {
    const { provider, calls } = stubProvider({ eth_chainId: inTurn("0x1", "0x2105") });
    await ensureChain(provider, BASE);
    expect(calls).toEqual([{ method: "eth_chainId" }, { method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] }, { method: "eth_chainId" }]);
  });

  test("a wallet that says yes but stays put: nothing is sent on the wrong chain", async () => {
    const { provider } = stubProvider({ eth_chainId: "0x1" });
    await expect(ensureChain(provider, BASE)).rejects.toThrow("didn't switch to Base");
  });

  test("a chain the wallet doesn't know (4902, also nested as MetaMask Mobile does): adds it, then switches", async () => {
    const nested = () => {
      throw { code: -32603, data: { originalError: { code: 4902 } } };
    };
    for (const unknown of [rpcError(4902), nested]) {
      const { provider, calls } = stubProvider({ eth_chainId: inTurn("0x1", "0x2105"), wallet_switchEthereumChain: inTurn(unknown, null) });
      await ensureChain(provider, BASE);
      expect(calls).toEqual([
        { method: "eth_chainId" },
        { method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] },
        { method: "wallet_addEthereumChain", params: [BASE] },
        { method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] },
        { method: "eth_chainId" },
      ]);
    }
  });

  test("a refusal stops there", async () => {
    const { provider, calls } = stubProvider({ eth_chainId: "0x1", wallet_switchEthereumChain: rpcError(4001, "User rejected the request.") });
    await expect(ensureChain(provider, BASE)).rejects.toMatchObject({ code: 4001 });
    expect(calls.map((c) => c.method)).toEqual(["eth_chainId", "wallet_switchEthereumChain"]);
  });
});

test("errorCode", () => {
  expect(errorCode({ code: 4001 })).toBe(4001);
  expect(errorCode({ code: -32603, data: { originalError: { code: 4902 } } })).toBe(4902);
  expect(errorCode(new Error("x"))).toBeNull();
  expect(errorCode("nope")).toBeNull();
});

test("accountsOf asks (or reads silently) and keeps only addresses", async () => {
  const address = "0x742d35cc6634c0532925a3b844bc454e4438f44e";
  const { provider, calls } = stubProvider({ eth_requestAccounts: [address, "junk", 7], eth_accounts: "nope" });
  expect(await accountsOf(provider, true)).toEqual([address]);
  expect(await accountsOf(provider, false)).toEqual([]);
  expect(calls.map((c) => c.method)).toEqual(["eth_requestAccounts", "eth_accounts"]);
});

test("sendTransaction passes the transaction as is and wants a hash back", async () => {
  const hash = `0x${"ab".repeat(32)}`;
  const tx = { from: "0x742d35cc6634c0532925a3b844bc454e4438f44e", to: "0x2cf1e1a7c3d5bf0e4b7af1d9e2b3c4d5e6f70819", value: "0x1", chainId: "0x2105" };
  const { provider, calls } = stubProvider({ eth_sendTransaction: hash });
  expect(await sendTransaction(provider, tx)).toBe(hash);
  expect(calls).toEqual([{ method: "eth_sendTransaction", params: [tx] }]);
  await expect(sendTransaction(stubProvider({ eth_sendTransaction: "0x" }).provider, tx)).rejects.toThrow("didn't send");
});

describe("waitForReceipt", () => {
  const fast = { timeoutMs: 200, everyMs: 1 };

  test("asks until the receipt is there (a node error is asked again) and reads its status", async () => {
    const { provider, calls } = stubProvider({ eth_getTransactionReceipt: inTurn(null, rpcError(-32000), { status: "0x1" }) });
    expect(await waitForReceipt(provider, "0xhash", fast)).toBe("success");
    expect(calls).toHaveLength(3);
    expect(calls[0]).toEqual({ method: "eth_getTransactionReceipt", params: ["0xhash"] });
  });

  test("a reverted transaction, and one never seen in time", async () => {
    expect(await waitForReceipt(stubProvider({ eth_getTransactionReceipt: { status: "0x0" } }).provider, "0xhash", fast)).toBe("reverted");
    expect(await waitForReceipt(stubProvider({ eth_getTransactionReceipt: null }).provider, "0xhash", { timeoutMs: 20, everyMs: 5 })).toBe("timeout");
  });
});
