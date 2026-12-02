import { describe, expect, test } from "bun:test";
import { refundPlan, walletOn } from "./refund";

const SOLANA = "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi";
const EVM_WALLET = "0x742d35cc6634c0532925a3b844bc454e4438f44e";
const EVM = "0x0000000000000000000000000000000000000002";
const NONE = { solana: null, evm: null };
const SOL_ONLY = { solana: SOLANA, evm: null };
const BOTH = { solana: SOLANA, evm: EVM_WALLET };

describe("walletOn", () => {
  test("the Solana wallet on Solana, the EVM wallet on every EVM chain, none elsewhere", () => {
    expect(walletOn("sol", BOTH)).toBe(SOLANA);
    for (const chain of ["eth", "base", "arb", "bsc", "hypercore"]) expect(walletOn(chain, BOTH)).toBe(EVM_WALLET);
    for (const chain of ["btc", "fogo", "tron", "sui", "near"]) expect(walletOn(chain, BOTH)).toBeNull();
    expect(walletOn("eth", SOL_ONLY)).toBeNull();
  });
});

describe("refundPlan", () => {
  test("a connected wallet on the chain sent from takes the refund directly", () => {
    expect(refundPlan({ from: "sol", to: "base", wallets: SOL_ONLY, recipient: EVM })).toEqual({ type: "origin_chain", address: SOLANA });
    expect(refundPlan({ from: "sol", to: "base", wallets: BOTH, recipient: EVM })).toEqual({ type: "origin_chain", address: SOLANA });
  });

  test("a connected EVM wallet takes refunds from any EVM chain", () => {
    for (const from of ["eth", "base", "arb", "pol"])
      expect(refundPlan({ from, to: "sol", wallets: BOTH, recipient: SOLANA })).toEqual({ type: "origin_chain", address: EVM_WALLET });
    expect(refundPlan({ from: "base", to: "btc", wallets: { solana: null, evm: EVM_WALLET }, recipient: "" })).toEqual({
      type: "origin_chain",
      address: EVM_WALLET,
    });
    // Not from a chain it holds nothing on.
    expect(refundPlan({ from: "btc", to: "eth", wallets: BOTH, recipient: EVM })).toEqual({ type: "intents" });
  });

  test("otherwise a refund key, for every chain, Bitcoin-style ones included", () => {
    for (const from of ["btc", "eth", "doge", "xrp", "ton", "stellar", "near"])
      expect(refundPlan({ from, to: "sol", wallets: SOL_ONLY, recipient: SOLANA })).toEqual({ type: "intents" });
    expect(refundPlan({ from: "sol", to: "base", wallets: NONE, recipient: EVM })).toEqual({ type: "intents" });
    // Never the receive address, even when one key would control it (an exchange or a Safe can't take a refund back).
    expect(refundPlan({ from: "eth", to: "base", wallets: NONE, recipient: EVM })).toEqual({ type: "intents" });
  });

  test("Hyperliquid refunds only on-chain: to the EVM wallet, else an EVM receive address, else nowhere", () => {
    expect(refundPlan({ from: "hypercore", to: "sol", wallets: BOTH, recipient: SOLANA })).toEqual({ type: "origin_chain", address: EVM_WALLET });
    expect(refundPlan({ from: "hypercore", to: "base", wallets: NONE, recipient: EVM })).toEqual({ type: "origin_chain", address: EVM });
    expect(refundPlan({ from: "hypercore", to: "arb", wallets: SOL_ONLY, recipient: EVM })).toEqual({ type: "origin_chain", address: EVM });
    expect(refundPlan({ from: "hypercore", to: "sol", wallets: SOL_ONLY, recipient: SOLANA })).toBeNull();
    expect(refundPlan({ from: "hypercore", to: "btc", wallets: NONE, recipient: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" })).toBeNull();
    expect(refundPlan({ from: "hypercore", to: "base", wallets: NONE, recipient: "" })).toBeNull();
  });
});
