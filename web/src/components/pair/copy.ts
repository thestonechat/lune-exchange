/**
 * A curated swap page's words, composed from true facts: the pair's own lines (`pairs.ts`), its tokens' and chains'
 * facts (`assets.ts`) and the speed tiers. What differs between pairs (one chain or two, a wallet or not, Bitcoin's
 * blocks, stablecoins) changes the sentences, not just the names in them.
 */
import { CHAINS, isEvmChain } from "@lune-exchange/shared/chains";
import { parsePairSlug, sideSlug } from "@lune-exchange/shared/swap-slugs";
import { EVM_WALLETS, SOLANA_WALLETS } from "@/components/wallet/wallet-catalog";
import { type Faq, receiveNotes, type Shown, sendNotes, shown, tokenName } from "./assets";
import { CURATED, type CuratedPair } from "./pairs";

/** How long a swap takes, by what it crosses: the landing's speed spans. */
export type Tier = "seconds" | "minute" | "bitcoin" | "slow";
export type Fact = { figure: string; text: string };
export type Step = { title: string; text: string };
export type PairLink = { href: string; from: string; to: string };

const listed = (names: string[]) => `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
const WALLETS = { Solana: listed(SOLANA_WALLETS.map((w) => w.name)), EVM: listed(EVM_WALLETS.map((w) => w.name)) };

/** Which wallets can sign on a chain: a Solana one, an EVM one (where it can pay), or none (send from anywhere). */
const walletFamily = (chain: string): keyof typeof WALLETS | null => (chain === "sol" ? "Solana" : CHAINS[chain]?.evmChainId ? "EVM" : null);

export function tierOf(from: string, to: string): Tier {
  if (from === "btc" || to === "btc") return "bitcoin";
  if (CHAINS[from]?.slow || CHAINS[to]?.slow) return "slow";
  return from === to && (from === "sol" || isEvmChain(from)) ? "seconds" : "minute";
}

/** The side's chain that confirms slowly (Dogecoin, Litecoin…), by name. */
const slowChainOf = (from: Shown, to: Shown) => (CHAINS[from.chain]?.slow ? from.chainName : to.chainName);

const sides = (pair: CuratedPair) => {
  const parsed = parsePairSlug(pair.slug);
  if (!parsed?.from.chain || !parsed.to.chain) throw new Error(`Curated pair ${pair.slug} must name both chains`);
  const from = { ...parsed.from, chain: parsed.from.chain };
  const to = { ...parsed.to, chain: parsed.to.chain };
  return { from: shown(from, sideSlug(from)), to: shown(to, sideSlug(to)) };
};

/** "Swap ETH" / "to SOL": the h1's two lines. Both chains are named when the symbols match (ETH to ETH on Base). */
function headline(from: Shown, to: Shown): [string, string] {
  const both = from.symbol === to.symbol;
  return [`Swap ${tokenName(from, both)}`, `to ${tokenName(to, both)}`];
}

function facts(tier: Tier, from: Shown, to: Shown): Fact[] {
  const time: Record<Tier, Fact> = {
    seconds: { figure: "Seconds", text: `for a swap within ${from.chainName}, once your wallet signs.` },
    minute: { figure: "< 1 min", text: `for most swaps from ${from.chainName} to ${to.chainName}.` },
    bitcoin: { figure: "10+ min", text: "Bitcoin's block time sets the pace. Each quote shows its estimate." },
    slow: { figure: "Minutes", text: `while ${slowChainOf(from, to)} confirms. Each quote shows its estimate.` },
  };
  return [
    { figure: "0.05%", text: "Lune fee, with the all-in cost on every quote" },
    time[tier],
    { figure: "No KYC", text: "No account and no refund address. Open the page and swap." },
    { figure: "0", text: "funds or keys held by Lune. Fully non-custodial." },
  ];
}

function steps(from: Shown, to: Shown, same: boolean): Step[] {
  const wallet = walletFamily(from.chain);
  const receiveWallet = walletFamily(to.chain);
  const approval =
    wallet === "EVM" && from.symbol !== CHAINS[from.chain]?.coin && from.symbol !== "ETH" ? " A token needs an exact-amount approval first." : "";
  const deposit = `Send ${from.symbol} on ${from.chainName} to the one-time address the swap gives you, from any wallet or exchange.`;
  const sign = wallet ? `Connect ${WALLETS[wallet]} and approve the swap in your wallet.${approval}` : "";
  return [
    {
      title: "Enter an amount",
      text: `Type how much ${from.symbol} to send, in ${from.symbol} or in dollars. The quote shows what you get, the all-in cost and the time.`,
    },
    {
      title: `Add your ${to.chainName} address`,
      text: `${to.symbol} arrives there.${receiveWallet ? ` A connected ${receiveWallet} wallet fills it in.` : ""}`,
    },
    same && sign
      ? { title: "Sign the swap", text: `${sign} Or ${deposit.charAt(0).toLowerCase()}${deposit.slice(1)}` }
      : { title: `Send ${from.symbol}`, text: sign ? `${deposit} Or ${sign.charAt(0).toLowerCase()}${sign.slice(1)}` : deposit },
    { title: `Get ${to.symbol}`, text: `It arrives on ${to.chainName}. The swap's page follows it to the end, and its link brings you back.` },
  ];
}

function speedLead(tier: Tier, from: Shown, to: Shown): string {
  const lead: Record<Tier, string> = {
    seconds: `Within ${from.chainName}, a signed swap settles in seconds.`,
    minute: `From ${from.chainName} to ${to.chainName}, most swaps finish in under a minute, confirmations included.`,
    bitcoin: "Bitcoin sets the pace: about 10 minutes or more, while its blocks confirm the transaction.",
    slow: `${slowChainOf(from, to)} confirms the transaction first, so this one takes minutes.`,
  };
  return `${lead[tier]} Every quote shows its own estimate.`;
}

function timeAnswer(tier: Tier, from: Shown, to: Shown): string {
  const answer: Record<Tier, string> = {
    seconds: `Seconds, when you sign it in your wallet: both sides are on ${from.chainName}. Sent to a deposit address, it waits for that transfer to confirm first.`,
    minute: `Most swaps from ${from.chainName} to ${to.chainName} finish in under a minute, counted from sending to arrival.`,
    bitcoin: "About 10 minutes or more. Bitcoin adds a block about every 10 minutes, and the swap waits for its Bitcoin transaction to confirm.",
    slow: `Minutes: ${slowChainOf(from, to)} confirms the transaction before the swap completes.`,
  };
  return `${answer[tier]} The quote shows its own estimate before you swap.`;
}

function faq(pair: CuratedPair, tier: Tier, from: Shown, to: Shown): Faq[] {
  const a = tokenName(from);
  const b = tokenName(to);
  const items: (Faq | undefined)[] = [
    { q: `How long does ${a} to ${b} take?`, a: timeAnswer(tier, from, to) },
    {
      q: `What does swapping ${a} to ${b} cost?`,
      a: `A 0.05% Lune fee, the swap fee and price impact, and ${to.chainName}'s network fee. The quote adds them up as the all-in cost, in dollars and as a percentage, before you swap. Lune adds no spread or markup.`,
    },
    {
      q: `Can I send ${from.symbol} from an exchange?`,
      a: `Yes. Withdraw ${from.symbol} on the ${from.chainName} network to the one-time address the swap gives you. If your exchange takes its fee out of the amount, add it on top: when less arrives, the swap's page asks for the rest.`,
    },
    pair.faq,
    from.asset?.faq,
    to.asset?.faq !== from.asset?.faq ? to.asset?.faq : undefined,
    { q: "Do I need an account or KYC?", a: "No. Open the page and swap. Lune stores no orders: your recent swaps live only in this browser." },
  ];
  return items.filter((item): item is Faq => !!item);
}

/** The other pages worth a click from this one: the way back, the same tokens elsewhere, then popular ones. */
function related(pair: CuratedPair, from: Shown, to: Shown): PairLink[] {
  const [fromKey, toKey] = [from.key, to.key];
  const score = (other: CuratedPair) => {
    const { from: f, to: t } = sides(other);
    if (f.key === toKey && t.key === fromKey) return 0;
    if (f.key === fromKey || t.key === toKey) return 1;
    if (f.symbol === from.symbol || t.symbol === to.symbol) return 2;
    if (f.key === toKey || t.key === fromKey) return 3;
    return other.popular ? 4 : 9;
  };
  return CURATED.filter((other) => other !== pair)
    .map((other, i) => ({ other, rank: score(other) * 100 + i }))
    .filter(({ rank }) => rank < 900)
    .sort((x, y) => x.rank - y.rank)
    .slice(0, 8)
    .map(({ other }) => pairLink(other));
}

/** A curated pair as a link: its path and both sides' names. */
export function pairLink(pair: CuratedPair): PairLink {
  const { from, to } = sides(pair);
  const both = from.symbol === to.symbol;
  return { href: `/swap/${pair.slug}`, from: tokenName(from, both), to: tokenName(to, both) };
}

/** How any swap goes: the words of a swap page built in the browser, for a pair with no page of its own. */
export const ANY_PAIR = {
  sub: "Send from any wallet or exchange to a one-time address. The quote shows what you get, the all-in cost and the time before you swap.",
  missing: "Lune doesn't list one of these tokens, or the link has a typo. Pick any two tokens in the form, or start from a popular swap.",
  how: {
    lead: "You send one token and get another, on one chain or across two. Nothing passes through an account of Lune's.",
    steps: [
      { title: "Enter an amount", text: "Type how much to send, in the token or in dollars. The quote shows what you get, the all-in cost and the time." },
      { title: "Add your receive address", text: "Where the token arrives, on its own chain. A connected wallet fills it in where it can." },
      {
        title: "Send or sign",
        text: "Send to the one-time address the swap gives you, from any wallet or exchange. On Solana and EVM chains, you can connect a wallet and approve the swap yourself instead.",
      },
      { title: "Get your tokens", text: "They arrive at your address. The swap's page follows it to the end, and its link brings you back." },
    ] satisfies Step[],
  },
};

export const POPULAR: readonly PairLink[] = CURATED.filter((pair) => pair.popular).map(pairLink);

export type PairCopy = ReturnType<typeof pairCopy>;

/** Everything a curated page says, from its entry. */
export function pairCopy(pair: CuratedPair) {
  const { from, to } = sides(pair);
  const same = from.chain === to.chain;
  const tier = tierOf(from.chain, to.chain);
  const stable = !!(from.asset?.stable && to.asset?.stable);
  const wallet = walletFamily(from.chain);
  const h1 = headline(from, to);
  const name = h1.join(" ");
  const title = `${name}: no account, no KYC · Lune Exchange`.length <= 60 ? `${name}: no account, no KYC · Lune Exchange` : `${name} · Lune Exchange`;
  const tail = [" No account or KYC. 0.05% Lune fee, all-in cost shown first.", " No account or KYC.", ""].find((t) => pair.sub.length + t.length <= 160);

  return {
    slug: pair.slug,
    path: `/swap/${pair.slug}`,
    from,
    to,
    tier,
    h1,
    /** The h1 names chains: a size down. */
    long: h1.some((line) => line.length > 12),
    title,
    description: `${pair.sub}${tail ?? ""}`,
    sub: pair.sub,
    facts: facts(tier, from, to),
    how: {
      lead: same
        ? `Both tokens are on ${from.chainName}, so you send and receive on the same network${wallet ? ", from the same wallet if you like" : ""}.`
        : `You send ${tokenName(from, true)} and get ${tokenName(to, true)}. Nothing passes through an account of Lune's: the swap settles from ${wallet ? "a one-time address or from your own wallet" : "a one-time address made for it"}.`,
      steps: steps(from, to, same),
    },
    costs: {
      lead: `A quote for ${tokenName(from)} to ${tokenName(to)} adds up three parts before you swap. Only the first is Lune's.`,
      swapFee: same
        ? "Charged by whoever fills the swap, plus price impact, which grows with the amount."
        : stable
          ? "Charged by whoever fills the swap. Between stablecoins it's less than the 0.20% or more that's common across chains."
          : "Charged by whoever fills the swap. Often 0.20% or more across chains.",
      networkFee: same
        ? `${to.chainName}'s network fee. When you sign, your wallet pays it. When you send to a one-time address, the delivery's fee is taken from what arrives.`
        : `${to.chainName}'s network fee, taken from what arrives.`,
      /** Costs lead the pair for stablecoins; time leads it where a chain sets the pace. */
      first: tier === "bitcoin" || tier === "slow" ? ("speed" as const) : ("costs" as const),
    },
    speed: { lead: speedLead(tier, from, to), slow: tier === "slow" ? slowChainOf(from, to) : undefined },
    sides: {
      lead: same
        ? `Both sides are on ${from.chainName}. Here's what each one needs.`
        : `${from.symbol} goes out on ${from.chainName}, and ${to.symbol} comes in on ${to.chainName}. Here's what each side needs.`,
      send: sendNotes(from),
      receive: receiveNotes(to, same),
    },
    refunds: {
      lead: `Every quote names the least ${to.symbol} you'll get. If the swap can't deliver it, your ${from.symbol} comes back. You never enter a refund address.`,
      cases: [
        ...(wallet
          ? [
              {
                when: `${wallet === "EVM" ? "An" : "A"} ${wallet} wallet is connected on ${from.chainName}`,
                what: `The ${from.symbol} goes straight back to that wallet.`,
              },
            ]
          : []),
        {
          when: wallet ? "You sent from another wallet or an exchange" : `You sent from any ${from.chainName} wallet or an exchange`,
          what: `Your browser keeps a refund key in the swap's link. Open it to claim the ${from.symbol} to any address, as ${from.symbol} or another token.`,
        },
      ],
    },
    faq: faq(pair, tier, from, to),
    related: related(pair, from, to),
  };
}
