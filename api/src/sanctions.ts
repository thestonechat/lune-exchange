/**
 * OFAC sanctions screening: every address in a request is checked against the digital currency addresses on OFAC's
 * SDN list (its "Digital Currency Address - XBT/ETH/…" ids), downloaded from OFAC's Sanctions List Service at start
 * and once a day after (SANCTIONS_URL), plus any SANCTIONS_EXTRA. A failed refresh keeps the last good list.
 *
 * Until the list has loaded once (a cold start, or OFAC unreachable), browsing quotes is screened against the extras
 * only: a quote moves and reserves nothing. Anything that can move funds (an order, a transaction to sign) first waits
 * for the list (sanctionsReady), and is refused as unavailable if it still hasn't loaded, so no swap starts unscreened.
 */
import { env } from "./env";
import { ApiFailure } from "./http";

const REFRESH_MS = 24 * 3_600_000;
const TIMEOUT_MS = 120_000;
/** Fewer than this means the file changed shape, not that OFAC delisted everyone. Today's list has about 1,000. */
const MIN_EXPECTED = 100;

/**
 * The form an address is compared in. Hex (EVM) addresses and bech32/CashAddr addresses (bc1…, ltc1…, bitcoincash:q…)
 * are case-insensitive, so they compare in lowercase (CashAddr without its prefix); anything else (base58: Solana,
 * Tron, legacy Bitcoin…) is case-sensitive and compares exactly.
 */
export function normalize(address: string): string {
  const text = address.trim();
  if (/^0x[0-9a-f]{40}$/i.test(text)) return text.toLowerCase();
  if (/^(bc1|tb1|ltc1|bitcoincash:)/i.test(text)) return text.toLowerCase().replace(/^bitcoincash:/, "");
  return text;
}

const ID = /<idType>Digital Currency Address - [^<]+<\/idType>\s*<idNumber>([^<]+)<\/idNumber>/g;

/** The digital currency addresses in OFAC's SDN.XML. */
export const parseSdn = (xml: string): string[] => Array.from(xml.matchAll(ID), (match) => match[1] ?? "").filter(Boolean);

let listed: ReadonlySet<string> | null = null;

/** Replaces the list; null forgets it, as before the first load. */
export function setSanctioned(addresses: Iterable<string> | null) {
  listed = addresses && new Set(Array.from(addresses, normalize));
}

export const sanctionsLoaded = () => listed !== null;

async function refresh() {
  try {
    const response = await fetch(env().SANCTIONS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    const addresses = parseSdn(await response.text());
    if (addresses.length < MIN_EXPECTED) throw new Error(`only ${addresses.length} addresses found`);
    setSanctioned(addresses);
    console.info(`Sanctions list loaded: ${listed?.size} addresses`);
  } catch (error) {
    const kept = listed ? `keeping the last list (${listed.size} addresses)` : "not loaded yet";
    console.error(`Sanctions list refresh failed (${error instanceof Error ? error.message : "unknown"}): ${kept}`);
  }
}

let loading: Promise<void> | null = null;
/** One download at a time: callers share the one under way. */
const load = () => (loading ??= refresh().finally(() => (loading = null)));

/** Loads the list in the background and refreshes it daily. Never blocks or fails the boot. */
export function startSanctionsRefresh() {
  void load();
  setInterval(load, REFRESH_MS).unref();
}

/**
 * Until the list has loaded once, waits for it (starting a download if none is under way) for at most `maxWaitMs`.
 * On a serverless cold start, the first request that could move funds waits for the list instead of being refused;
 * if it still isn't there, `screen` refuses as before.
 */
export async function sanctionsReady(maxWaitMs = 30_000) {
  if (listed) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([load(), new Promise((resolve) => (timer = setTimeout(resolve, maxWaitMs)))]);
  clearTimeout(timer);
}

const isSanctioned = (address: string) => {
  const key = normalize(address);
  return !!listed?.has(key) || env().SANCTIONS_EXTRA.some((extra) => normalize(extra) === key);
};

/**
 * Refuses the request if any address is sanctioned. `browse` (a quote) passes while the list has never loaded;
 * `transact` (an order, a transaction to sign) doesn't.
 */
export function screen(addresses: readonly (string | undefined)[], purpose: "browse" | "transact") {
  if (addresses.some((address) => address && isSanctioned(address))) throw new ApiFailure("restricted", "We can't swap with this address.");
  if (!listed && purpose === "transact") throw new ApiFailure("unavailable", "We can't check addresses right now. Try again in a moment.");
}
