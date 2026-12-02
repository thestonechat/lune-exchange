/**
 * The wallets the wallet sheet suggests when they aren't in this browser, and those coming later. Logos are static
 * files in /public/wallets (sources in its README); a wallet in the browser uses its own.
 */

export type KnownWallet = {
  name: string;
  icon: string;
  /** Its official download page. */
  install: string;
  /** A bare mark (no background of its own): drawn smaller, inside its tile. */
  bare?: boolean;
  /** EIP-6963 ids it announces itself with (EVM). */
  rdns?: readonly string[];
  /** A link that opens a page in the wallet app's own browser, for a phone without the wallet in its browser. */
  open?: (page: Page) => string;
};

/** This page, without its fragment: an order's `#rk=` refund key never leaves this browser. */
export type Page = { url: string; origin: string; host: string };

const enc = encodeURIComponent;

export const SOLANA_WALLETS: readonly KnownWallet[] = [
  {
    name: "Phantom",
    icon: "/wallets/phantom.svg",
    install: "https://phantom.com/download",
    open: (page) => `https://phantom.app/ul/browse/${enc(page.url)}?ref=${enc(page.origin)}`,
  },
  {
    name: "Solflare",
    icon: "/wallets/solflare.svg",
    install: "https://solflare.com/download",
    open: (page) => `https://solflare.com/ul/v1/browse/${enc(page.url)}?ref=${enc(page.origin)}`,
  },
  { name: "Backpack", icon: "/wallets/backpack.png", bare: true, install: "https://backpack.app/download" },
];

export const EVM_WALLETS: readonly KnownWallet[] = [
  {
    name: "MetaMask",
    icon: "/wallets/metamask.svg",
    bare: true,
    install: "https://metamask.io/download",
    rdns: ["io.metamask", "io.metamask.mobile"],
    open: (page) => `https://metamask.app.link/dapp/${page.host}`,
  },
  { name: "Rabby", icon: "/wallets/rabby.svg", install: "https://rabby.io", rdns: ["io.rabby"] },
  { name: "Coinbase Wallet", icon: "/wallets/coinbase.svg", install: "https://www.coinbase.com/wallet/downloads", rdns: ["com.coinbase.wallet"] },
];

/** Chains (and WalletConnect) the sheet lists as coming: shown, not pressable. */
export const COMING_SOON: readonly { name: string; note: string; icons: readonly string[] }[] = [
  { name: "Bitcoin", note: "Xverse, Leather, UniSat", icons: ["/wallets/xverse.png", "/wallets/leather.png", "/wallets/unisat.png"] },
  { name: "TON", note: "Tonkeeper", icons: ["/wallets/tonkeeper.png"] },
  { name: "Tron", note: "TronLink", icons: ["/wallets/tronlink.png"] },
  { name: "Sui", note: "Slush", icons: ["/wallets/slush.svg"] },
  { name: "WalletConnect", note: "QR for any mobile wallet", icons: ["/wallets/walletconnect.svg"] },
];

/** The suggestions not already in the browser (matched by name, or by EIP-6963 rdns). */
export function notInstalled(known: readonly KnownWallet[], found: readonly { name: string; rdns?: string | null }[]): KnownWallet[] {
  const names = new Set(found.map((w) => w.name.toLowerCase()));
  const ids = new Set(found.flatMap((w) => (w.rdns ? [w.rdns] : [])));
  return known.filter((w) => !names.has(w.name.toLowerCase()) && !w.rdns?.some((id) => ids.has(id)));
}
