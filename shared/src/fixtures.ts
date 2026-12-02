/** Small, valid fixtures for unit tests, shaped like 1Click's real data. */

import { chainOf } from "./chains";
import type { Quote } from "./contracts/quote";
import type { Token } from "./contracts/tokens";

export function token(symbol: string, chainId: string, decimals: number, extra: Partial<Token> = {}): Token {
  const chain = chainOf(chainId);
  if (!chain) throw new Error(`No chain ${chainId}`);
  return {
    assetId: `nep141:${chainId}-${symbol.toLowerCase()}.omft.near`,
    symbol,
    name: symbol,
    decimals,
    chain,
    contract: null,
    priceUsd: null,
    icon: null,
    ...extra,
  };
}

export const SOL = token("SOL", "sol", 9, { assetId: "nep141:sol.omft.near", priceUsd: 140 });
export const USDC = token("USDC", "sol", 6, { contract: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", priceUsd: 1 });
export const BTC = token("BTC", "btc", 8, { assetId: "nep141:btc.omft.near", priceUsd: 90_000 });

export function quote(send: [Token, string], receive: [Token, string], extra: Partial<Quote> = {}): Quote {
  return {
    provider: "near-intents",
    flow: "deposit",
    firm: true,
    send: { token: send[0], amount: send[1] },
    receive: { token: receive[0], amount: receive[1] },
    minReceive: { token: receive[0], amount: receive[1] },
    sendUsd: null,
    receiveUsd: null,
    feeBps: 0,
    deliveryFee: null,
    etaSeconds: 20,
    quotedAt: "2026-11-30T10:00:00.000Z",
    ...extra,
  };
}
