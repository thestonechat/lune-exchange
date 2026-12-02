/**
 * What's true about each token the curated swap pages cover, and about its chain: the facts their copy is made from.
 * Keyed by canonical side slug (`btc`, `usdc-sol`). Contracts were checked against the live token list (Dec 2 2026);
 * `pairs.test.ts` checks every side against a recorded copy of it.
 */
import { CHAINS } from "@lune-exchange/shared/chains";
import { homeChainOf, type PairSide, symbolSlug } from "@lune-exchange/shared/swap-slugs";

export type Faq = { q: string; a: string };

type ChainFacts = {
  /** The coin its network fees are paid in. */
  fee: string;
  /** What a receive address looks like, as a phrase. */
  address: string;
};

/** Per chain: the fee coin and the receive address, for every chain a curated page sends from or to. */
const CHAIN_FACTS: Record<string, ChainFacts> = {
  btc: { fee: "BTC", address: "any standard Bitcoin address: legacy (1…), nested SegWit (3…), SegWit (bc1q…) or Taproot (bc1p…)" },
  eth: { fee: "ETH", address: "an Ethereum address (0x…)" },
  sol: { fee: "SOL", address: "a Solana address" },
  base: { fee: "ETH", address: "an address on Base (0x…)" },
  arb: { fee: "ETH", address: "an address on Arbitrum (0x…)" },
  op: { fee: "ETH", address: "an address on Optimism (0x…)" },
  pol: { fee: "POL", address: "an address on Polygon (0x…)" },
  bsc: { fee: "BNB", address: "an address on BNB Chain (0x…)" },
  avax: { fee: "AVAX", address: "a C-Chain address (0x…)" },
  tron: { fee: "TRX", address: "a Tron address (T…)" },
  ton: { fee: "TON", address: "a TON address" },
  sui: { fee: "SUI", address: "a Sui address (0x and 64 hex characters)" },
  xrp: { fee: "XRP", address: "an XRP Ledger address (r…)" },
  doge: { fee: "DOGE", address: "a Dogecoin address (D…)" },
  ltc: { fee: "LTC", address: "a Litecoin address (L…, M…, 3… or ltc1…)" },
  zec: { fee: "ZEC", address: "a transparent Zcash address (t1… or t3…). Shielded addresses can't receive here" },
};

export type Asset = {
  /** As people write it. */
  symbol: string;
  /** Chain id. */
  chain: string;
  stable?: boolean;
  /** One more thing to know when sending it, beyond the network and its fee. */
  send?: string;
  /** One more thing to know when receiving it. */
  receive?: string;
  /** A question only this token raises. */
  faq?: Faq;
};

const BTC_WAIT =
  "Bitcoin adds a block about every 10 minutes, and the swap starts once your deposit is confirmed. A low network fee can keep it waiting longer.";

/** The curated pages' tokens. */
export const ASSETS: Record<string, Asset> = {
  btc: {
    symbol: "BTC",
    chain: "btc",
    send: BTC_WAIT,
    faq: {
      q: "Why does a swap with Bitcoin take longer?",
      a: "Bitcoin adds a block about every 10 minutes, and a swap waits for its Bitcoin transaction to confirm. The quote's time estimate already counts it.",
    },
  },
  eth: { symbol: "ETH", chain: "eth", send: "This is ETH on Ethereum itself. ETH on Base, Arbitrum or Optimism is a different token here, with its own swap." },
  "eth-base": { symbol: "ETH", chain: "base", send: "This is ETH on Base. ETH on Ethereum is a different token here: send on the Base network only." },
  "eth-arb": {
    symbol: "ETH",
    chain: "arb",
    send: "This is ETH on Arbitrum One. ETH on Ethereum is a different token here: send on the Arbitrum network only.",
  },
  sol: { symbol: "SOL", chain: "sol", send: "If you send your whole balance from a wallet, leave a little SOL for the network fee." },
  "usdc-sol": { symbol: "USDC", chain: "sol", stable: true, send: "USDC on Solana is the SPL token with the mint EPjFW…Dt1v." },
  "usdc-eth": { symbol: "USDC", chain: "eth", stable: true, send: "USDC on Ethereum is the ERC-20 at 0xA0b8…eB48." },
  "usdc-base": {
    symbol: "USDC",
    chain: "base",
    stable: true,
    send: "This is native USDC on Base (0x8335…2913), issued by Circle, not the older bridged USDbC.",
  },
  "usdc-arb": { symbol: "USDC", chain: "arb", stable: true, send: "This is native USDC on Arbitrum (0xaf88…5831), not the bridged USDC.e." },
  "usdc-op": { symbol: "USDC", chain: "op", stable: true, send: "This is native USDC on Optimism (0x0b2C…Ff85), not the bridged USDC.e." },
  "usdc-polygon": { symbol: "USDC", chain: "pol", stable: true, send: "This is native USDC on Polygon (0x3c49…3359), not the bridged USDC.e." },
  "usdt-eth": { symbol: "USDT", chain: "eth", stable: true, send: "USDT on Ethereum is the ERC-20 at 0xdAC1…1ec7." },
  "usdt-tron": {
    symbol: "USDT",
    chain: "tron",
    stable: true,
    send: "USDT on Tron is the TRC-20 token. A transfer uses energy, which costs TRX unless your wallet has energy staked.",
    faq: {
      q: "Do I need TRX to send USDT on Tron?",
      a: "From your own wallet, yes: Tron charges the transfer in energy, which costs TRX unless you have some staked. From an exchange, no: its withdrawal fee covers the transfer.",
    },
  },
  "usdt-bsc": { symbol: "USDT", chain: "bsc", stable: true, send: "USDT on BNB Chain is the BEP-20 token (0x55d3…7955)." },
  "usdt-ton": { symbol: "USDT", chain: "ton", stable: true, send: "USDT on TON is a jetton. Sending it from a wallet costs a little TON for the network fee." },
  bnb: { symbol: "BNB", chain: "bsc", send: "Send BNB on BNB Chain only, not BNB on another network." },
  trx: { symbol: "TRX", chain: "tron" },
  xrp: {
    symbol: "XRP",
    chain: "xrp",
    receive: "XRP is delivered to an address only, with no destination tag. Receive it in a wallet you control, not an exchange account that needs a tag.",
    faq: {
      q: "Can I receive XRP straight to an exchange?",
      a: "Only to an exchange address that needs no destination tag. Lune can't add one, so a tagged exchange deposit may not be credited. A wallet you control is safest.",
    },
  },
  doge: { symbol: "DOGE", chain: "doge", send: "Dogecoin deposits need confirmations before the swap starts, which takes minutes." },
  ltc: { symbol: "LTC", chain: "ltc", send: "Litecoin adds a block about every 2.5 minutes, and the swap starts once your deposit is confirmed." },
  zec: { symbol: "ZEC", chain: "zec", send: "Zcash adds a block about every 75 seconds, and the swap starts once your deposit is confirmed." },
  sui: { symbol: "SUI", chain: "sui" },
  avax: { symbol: "AVAX", chain: "avax", send: "Send AVAX on the C-Chain (the EVM one), not the X-Chain or P-Chain." },
};

/** A side as the page shows it: its symbol (the asset's casing, else uppercase) and its chain. */
export type Shown = {
  key: string;
  symbol: string;
  chain: string;
  chainName: string;
  /** The chain is part of how it's named ("USDC on Solana"): it's not this chain's own coin. */
  named: boolean;
  asset: Asset | undefined;
};

export function shown(side: PairSide & { chain: string }, key: string): Shown {
  const asset = ASSETS[key];
  return {
    key,
    symbol: asset?.symbol ?? side.symbol.toUpperCase(),
    chain: side.chain,
    chainName: CHAINS[side.chain]?.name ?? side.chain,
    named: homeChainOf(symbolSlug(side.symbol)) !== side.chain,
    asset,
  };
}

/** "USDC on Solana", "ETH": a token as a sentence names it. */
export const tokenName = (side: Shown, alwaysChain = false) => (side.named || alwaysChain ? `${side.symbol} on ${side.chainName}` : side.symbol);

/** What to know when you send a token: the network, its fee coin, then the token's own note. */
export function sendNotes(side: Shown): string[] {
  const facts = CHAIN_FACTS[side.chain];
  const notes = [`Send ${side.symbol} on ${side.chainName} only. Anything else sent to the swap's address is lost.`];
  if (facts && facts.fee !== side.symbol) notes.push(`From your own wallet, ${side.chainName}'s network fee is paid in ${facts.fee}, so keep a little.`);
  if (side.asset?.send) notes.push(side.asset.send);
  return notes;
}

/** What to know when you receive a token: the address, the fee (for a delivery from another chain), then the token's own note. */
export function receiveNotes(side: Shown, sameChain: boolean): string[] {
  const facts = CHAIN_FACTS[side.chain];
  const notes = [`${side.symbol} arrives at ${facts?.address ?? `your ${side.chainName} address`}.`];
  if (!sameChain) notes.push(`${side.chainName}'s network fee for the delivery comes out of what arrives, and the quote already counts it.`);
  if (side.asset?.receive) notes.push(side.asset.receive);
  return notes;
}
