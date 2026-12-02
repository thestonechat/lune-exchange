/**
 * The curated swap pages: built at deploy, indexed, linked from the landing page and each other. Picked from what
 * people swap most: the majors both ways, stablecoins between the big chains, and the Solana and EVM L2 favourites.
 * Each slug is canonical (`pairs.test.ts` checks it), and each `sub` is written for its pair: the facts sections are
 * composed from `assets.ts`, so the sub carries what's particular to this one.
 */
import type { Faq } from "./assets";

export type CuratedPair = {
  slug: string;
  /** The hero's one line: what this swap does for the reader, true for this pair. */
  sub: string;
  /** Listed under "Popular swaps" on the landing page. */
  popular?: boolean;
  /** A question only this pair raises. */
  faq?: Faq;
};

/** No seven-day wait: the official way back from an optimistic rollup is a withdrawal through its bridge. */
const rollupFaq = (chain: string): Faq => ({
  q: `Is this the same as withdrawing through ${chain}'s bridge?`,
  a: `No. A withdrawal through ${chain}'s official bridge waits about seven days before the ETH is free on Ethereum. This is a swap: ETH on ${chain} goes in and ETH on Ethereum comes out, most often in under a minute, for the all-in cost on the quote.`,
});

export const CURATED: readonly CuratedPair[] = [
  // Bitcoin, Ethereum and Solana, both ways.
  { slug: "btc-to-eth", popular: true, sub: "Send BTC from any wallet or exchange and get ETH at your Ethereum address once Bitcoin confirms the deposit." },
  { slug: "eth-to-btc", popular: true, sub: "Send ETH from any wallet or exchange, or sign in your own, and get BTC at any Bitcoin address you choose." },
  { slug: "btc-to-sol", popular: true, sub: "Turn BTC into SOL at your Solana address. The swap starts when Bitcoin confirms your deposit." },
  { slug: "sol-to-btc", popular: true, sub: "Send SOL from Phantom, Solflare or an exchange and receive BTC on Bitcoin itself, not a wrapped token." },
  { slug: "eth-to-sol", popular: true, sub: "Send ETH on Ethereum and get SOL at your Solana address. Most swaps between the two finish in under a minute." },
  {
    slug: "sol-to-eth",
    popular: true,
    sub: "Move from Solana to Ethereum in one swap: send SOL and get ETH at your 0x address, most often in under a minute.",
  },

  // Bitcoin to and from dollars.
  { slug: "btc-to-usdt-eth", sub: "Sell BTC for USDT on Ethereum without an exchange account. The dollars arrive at your own 0x address." },
  { slug: "usdt-eth-to-btc", sub: "Buy BTC with USDT on Ethereum and receive it at your own Bitcoin address, with no account to open." },
  { slug: "btc-to-usdc-eth", sub: "Swap BTC into USDC on Ethereum. Send from any Bitcoin wallet, and the USDC lands at your 0x address." },
  { slug: "usdc-eth-to-btc", sub: "Swap USDC on Ethereum for BTC. Send from your wallet or an exchange, and receive at any Bitcoin address." },
  { slug: "btc-to-usdc-sol", popular: true, sub: "Sell BTC for USDC that lands on Solana. The swap starts once Bitcoin confirms your deposit." },
  { slug: "usdc-sol-to-btc", sub: "Turn USDC on Solana into BTC on Bitcoin. Sign in Phantom or Solflare, or send from any exchange." },
  { slug: "usdt-tron-to-btc", sub: "Swap USDT on Tron for BTC at your own Bitcoin address. Send it from an exchange or any Tron wallet." },
  { slug: "btc-to-usdt-tron", sub: "Sell BTC for USDT on Tron and receive it at any Tron address, ready to send on." },

  // One chain, both sides.
  { slug: "eth-to-usdc-eth", sub: "Sell ETH for USDC without leaving Ethereum: sign one transaction in your wallet, or send from an exchange." },
  { slug: "usdc-eth-to-eth", sub: "Buy ETH with USDC on Ethereum, on one chain: approve and sign in your wallet, or send from an exchange." },
  { slug: "eth-to-usdt-eth", sub: "Sell ETH for USDT on Ethereum in one transaction from your wallet, or by sending from an exchange." },
  { slug: "sol-to-usdc-sol", popular: true, sub: "Sell SOL for USDC on Solana. Connect Phantom, Solflare or Backpack, and the swap settles in seconds." },
  { slug: "usdc-sol-to-sol", sub: "Buy SOL with USDC on Solana in one signed transaction, settled in seconds." },
  { slug: "bnb-to-usdt-bsc", sub: "Sell BNB for USDT without leaving BNB Chain. Sign it in your wallet and it settles in seconds." },
  { slug: "eth-base-to-usdc-base", sub: "Sell ETH for USDC without leaving Base. Sign one transaction and it settles in seconds." },

  // Majors across chains.
  { slug: "eth-to-usdc-sol", sub: "Swap ETH on Ethereum for USDC on Solana: one swap across two chains, most finished in under a minute." },
  { slug: "sol-to-usdc-eth", sub: "Swap SOL for USDC that arrives on Ethereum, at any 0x address you give." },
  { slug: "bnb-to-eth", popular: true, sub: "Swap BNB on BNB Chain for ETH on Ethereum. Send from any wallet or exchange, or sign in MetaMask." },
  { slug: "eth-to-bnb", sub: "Get BNB on BNB Chain for your ETH, delivered to your 0x address in one swap." },
  { slug: "bnb-to-sol", sub: "Move from BNB Chain to Solana: send BNB and get SOL at your Solana address." },
  { slug: "trx-to-eth", sub: "Swap TRX on Tron for ETH on Ethereum. Send TRX from any Tron wallet or exchange." },
  { slug: "trx-to-sol", sub: "Swap TRX for SOL across chains: send from Tron and receive at your Solana address." },
  { slug: "xrp-to-btc", popular: true, sub: "Swap XRP for BTC. Send from any XRP wallet or exchange, and receive at your Bitcoin address." },
  { slug: "xrp-to-usdc-eth", sub: "Sell XRP for USDC on Ethereum, delivered to your own 0x address." },
  { slug: "xrp-to-sol", sub: "Swap XRP on the XRP Ledger for SOL on Solana in one step." },
  { slug: "btc-to-xrp", sub: "Swap BTC for XRP. It's delivered to an XRP Ledger address with no tag, so use a wallet you control." },
  { slug: "doge-to-btc", popular: true, sub: "Swap DOGE for BTC, from your Dogecoin wallet or an exchange to any Bitcoin address." },
  { slug: "doge-to-sol", sub: "Swap DOGE for SOL: send from Dogecoin, and receive at your Solana address once the deposit confirms." },
  { slug: "ltc-to-btc", sub: "Swap LTC for BTC. Litecoin confirms your deposit in minutes, then the BTC goes out to your address." },
  { slug: "zec-to-btc", popular: true, sub: "Swap ZEC for BTC, from any Zcash wallet or exchange to your own Bitcoin address." },
  { slug: "btc-to-zec", sub: "Swap BTC for ZEC, paid to a transparent Zcash address (t1… or t3…)." },
  { slug: "sui-to-sol", sub: "Swap SUI on Sui for SOL on Solana, sent from any Sui wallet or exchange." },
  { slug: "avax-to-eth", sub: "Swap AVAX on the C-Chain for ETH on Ethereum. Send from any wallet or exchange, or sign in MetaMask." },

  // Stablecoins between chains.
  {
    slug: "usdc-sol-to-usdc-eth",
    popular: true,
    sub: "Move USDC from Solana to Ethereum. Fees between stablecoins are lower, and the quote shows the all-in cost first.",
    faq: {
      q: "Do I get back exactly what I send?",
      a: "Close to it, not exactly: the Lune fee, the swap fee and Ethereum's network fee come out of it. The quote shows the least USDC you'll get on Ethereum before you swap.",
    },
  },
  { slug: "usdc-eth-to-usdc-sol", sub: "Move USDC from Ethereum to Solana in one swap. It arrives at your Solana address, most often in under a minute." },
  { slug: "usdc-eth-to-usdc-base", popular: true, sub: "Move USDC from Ethereum to Base. It arrives as native USDC at your address on Base." },
  { slug: "usdc-base-to-usdc-eth", sub: "Bring USDC from Base back to Ethereum, as native USDC, in one swap." },
  { slug: "usdc-arb-to-usdc-base", sub: "Move native USDC from Arbitrum to Base. Sign in MetaMask, Rabby or Coinbase Wallet, or send from an exchange." },
  { slug: "usdc-base-to-usdc-arb", sub: "Move USDC from Base to Arbitrum, native USDC on both sides." },
  { slug: "usdc-base-to-usdc-sol", sub: "Move USDC from Base to Solana: from your EVM wallet to your Solana address." },
  { slug: "usdc-sol-to-usdc-base", sub: "Move USDC from Solana to Base: from your Solana wallet to any address on Base." },
  { slug: "usdc-arb-to-usdc-sol", sub: "Move USDC from Arbitrum to Solana in one swap, with the all-in cost on the quote." },
  { slug: "usdc-eth-to-usdc-arb", sub: "Move USDC from Ethereum to Arbitrum One, where it arrives as native USDC." },
  { slug: "usdc-op-to-usdc-base", sub: "Move native USDC from Optimism to Base, two networks that both pay gas in ETH." },
  { slug: "usdc-polygon-to-usdc-base", sub: "Move native USDC from Polygon to Base. Polygon's network fee is paid in POL, Base's in ETH." },
  {
    slug: "usdt-tron-to-usdc-base",
    popular: true,
    sub: "Swap USDT on Tron for USDC on Base. Send from an exchange or a Tron wallet, and it arrives at your 0x address.",
  },
  { slug: "usdt-tron-to-usdt-eth", popular: true, sub: "Move USDT from Tron to Ethereum, from any Tron wallet or exchange to your 0x address." },
  { slug: "usdt-eth-to-usdt-tron", sub: "Move USDT from Ethereum to Tron, delivered to your T… address." },
  { slug: "usdt-tron-to-usdc-sol", sub: "Swap USDT on Tron for USDC on Solana: two stablecoins, two chains, one swap." },
  { slug: "usdt-bsc-to-usdt-tron", sub: "Move USDT from BNB Chain to Tron. Sign in your EVM wallet or send from an exchange." },
  { slug: "usdt-ton-to-usdt-tron", sub: "Move USDT from TON to Tron, from any TON wallet or exchange to your Tron address." },

  // Ethereum's L2s and Solana.
  { slug: "eth-to-eth-base", popular: true, sub: "Move ETH from Ethereum to Base. It arrives as ETH on Base, at your 0x address." },
  { slug: "eth-base-to-eth", sub: "Bring ETH from Base back to Ethereum without the official bridge's seven-day wait.", faq: rollupFaq("Base") },
  { slug: "eth-to-eth-arb", sub: "Move ETH from Ethereum to Arbitrum One in one swap." },
  { slug: "eth-arb-to-eth", sub: "Bring ETH from Arbitrum back to Ethereum without the official bridge's seven-day wait.", faq: rollupFaq("Arbitrum") },
  { slug: "eth-arb-to-eth-base", popular: true, sub: "Move ETH from Arbitrum to Base. A connected wallet fills in its own address on Base for you." },
  { slug: "eth-base-to-sol", sub: "Swap ETH on Base for SOL on Solana, straight from your Base wallet." },
  { slug: "sol-to-eth-base", sub: "Swap SOL for ETH on Base, delivered to any 0x address." },
  { slug: "eth-arb-to-sol", sub: "Swap ETH on Arbitrum for SOL, from your EVM wallet to your Solana address." },
  { slug: "sol-to-usdc-base", sub: "Sell SOL for USDC on Base in one swap across two chains." },
];

export const CURATED_SLUGS: ReadonlySet<string> = new Set(CURATED.map((pair) => pair.slug));
