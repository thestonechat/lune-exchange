/**
 * Which quote is the pick. The most delivered wins, scored as `receive × (1 − haircut)`: an estimate (a quote that isn't
 * firm) gives up 10 bps against a committed amount. A much faster runner-up wins when it gives up almost nothing: within
 * 5 bps of the best score, while the best takes at least twice as long and a minute more. Equal scores go to the
 * provider whose refunds are easiest (the order of `providerSchema`).
 */
import { type ProviderId, providerSchema, type Quote } from "@lune-exchange/shared/contracts/quote";

const BPS = 10_000n;
export const ESTIMATE_HAIRCUT_BPS = 10n;
export const FASTER_WITHIN_BPS = 5n;
export const FASTER_RATIO = 2;
export const FASTER_BY_SECONDS = 60;

const refundOrder = (id: ProviderId) => providerSchema.options.indexOf(id);

/** The amount delivered, less the haircut for an estimate, in `receive` base units × 10 000. */
export const score = (quote: Quote) => BigInt(quote.receive.amount) * (BPS - (quote.firm ? 0n : ESTIMATE_HAIRCUT_BPS));

/** Higher score first; equal scores in refund order. */
const byScore = (a: Quote, b: Quote) => {
  const [x, y] = [score(a), score(b)];
  return x > y ? -1 : x < y ? 1 : refundOrder(a.provider) - refundOrder(b.provider);
};

/** The pick, then every other quote by score. */
export function rank(quotes: readonly Quote[]): Quote[] {
  const sorted = [...quotes].sort(byScore);
  const [best] = sorted;
  if (!best) return [];
  const floor = (score(best) * (BPS - FASTER_WITHIN_BPS)) / BPS;
  const faster = sorted.find(
    (q) => q !== best && score(q) >= floor && best.etaSeconds >= FASTER_RATIO * q.etaSeconds && best.etaSeconds - q.etaSeconds >= FASTER_BY_SECONDS,
  );
  return faster ? [faster, ...sorted.filter((q) => q !== faster)] : sorted;
}

/** Whether `quote` would beat `pick` (or there's no pick): what "connect a wallet for a better price" rests on. */
export const beats = (quote: Quote, pick: Quote | undefined) => !pick || score(quote) > score(pick);

/**
 * Seconds until a transaction on a chain counts as confirmed for the providers: what their own estimates leave out
 * (they count from the confirmed deposit). Typical, not worst-case.
 */
const CONFIRM_SECONDS: Record<string, number> = {
  btc: 600,
  bch: 600,
  ltc: 150,
  zec: 150,
  dash: 150,
  doge: 60,
  cardano: 40,
  eth: 15,
  starknet: 10,
  ton: 6,
  stellar: 6,
  pol: 5,
  xrp: 4,
  tron: 3,
  bsc: 3,
  near: 2,
  sui: 1,
  aptos: 1,
  sol: 1,
};
const L2_SECONDS = 2;

export const confirmSeconds = (chain: string) => CONFIRM_SECONDS[chain] ?? L2_SECONDS;
