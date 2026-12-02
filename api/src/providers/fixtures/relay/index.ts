/** Relay test fixtures: live keyless responses captured Nov 30 2026 (trimmed), the tokens and addresses they use. */

import { spyOn } from "bun:test";
import { SOL, token, USDC } from "@lune-exchange/shared/fixtures";
import * as envModule from "../../../env";
import { parseV2, parseV3, type RelayQuote } from "../../relay-client";

export { SOL, USDC };
export const ETH = token("ETH", "eth", 18, { assetId: "nep141:eth.omft.near", priceUsd: 1660 });
export const ETH_USDC = token("USDC", "eth", 6, { contract: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", priceUsd: 1 });
export const BASE_USDC = token("USDC", "base", 6, { contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", priceUsd: 1 });
export const ARB_USDC = token("USDC", "arb", 6, { contract: "0xaf88d065e77c8cc2239327c5edb3a432268e5831", priceUsd: 1 });
export const BASE_ETH = token("ETH", "base", 18, { priceUsd: 1660 });
export const BTC = token("BTC", "btc", 8, { assetId: "nep141:btc.omft.near" });
export const TRX = token("TRX", "tron", 6);
export const TRON_USDT = token("USDT", "tron", 6, { contract: "TR7NHqjeKQxGTCi8q8ZQpKHzmzSgrQNpCQ", priceUsd: 1 });
export const ADI = token("ADI", "adi", 18);

/** The research wallets the quotes were made for (no funds), and the stand-in EVM fee wallet. */
export const EVM = "0xAc996311c41FFCdA956c6D0A6aF0947Fd46D97CD";
export const SOLANA = "9kVesLigvCLyHsuFsX72SUVFDH5nG8TL2mE3ZwjRBJge";
export const FEE = "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3";
export const SECRET = "a-test-order-secret-that-is-long-enough";

export const stubEnv = (overrides: Partial<envModule.Env> = {}) =>
  spyOn(envModule, "env").mockReturnValue({ ...envModule.parseEnv({}), FEE_BPS: 5, EVM_FEE_WALLET: FEE, ORDER_SECRET: SECRET, ...overrides });

const json = (name: string): Promise<unknown> => Bun.file(`${import.meta.dir}/${name}.json`).json();
/** A quote fixture, read fresh (tests may alter it). */
export const v2 = async (name: string): Promise<RelayQuote> => parseV2(await json(`v2-${name}`));
export const v3 = async (name: string): Promise<RelayQuote> => parseV3(await json(`v3-${name}`));
export const raw = json;
