/**
 * Providers and the ids built from them. No zod here: the browser imports it (the contracts in
 * ./contracts build their enums from these lists).
 */

/** In the order of how easy a refund is with each: equal quotes go to the earlier one. */
export const PROVIDERS = ["near-intents", "relay", "jupiter", "kyber", "mayan"] as const;
export type ProviderId = (typeof PROVIDERS)[number];
/** The providers that settle by deposit address. */
export const DEPOSIT_PROVIDERS = ["near-intents", "relay"] as const satisfies readonly ProviderId[];
export type DepositProviderId = (typeof DEPOSIT_PROVIDERS)[number];
/** The providers whose transaction a connected wallet signs. */
export const WALLET_PROVIDERS = ["relay", "jupiter", "kyber", "mayan"] as const satisfies readonly ProviderId[];
export type WalletProviderId = (typeof WALLET_PROVIDERS)[number];

const isOneOf = <T extends string>(list: readonly T[], text: string | undefined): text is T => !!text && (list as readonly string[]).includes(text);

/** `<provider>:<id>`. A NEAR Intents id stays readable without its prefix (links made before there were others). */
export const orderIdOf = (provider: DepositProviderId, id: string) => `${provider}:${id}`;

export function parseOrderId(text: string): { provider: DepositProviderId; id: string } {
  const at = text.indexOf(":");
  const prefix = at === -1 ? undefined : text.slice(0, at);
  return isOneOf(DEPOSIT_PROVIDERS, prefix) ? { provider: prefix, id: text.slice(at + 1) } : { provider: "near-intents", id: text };
}

/** `<provider>:<chain id>:<transaction hash, or the provider's tracking id>`. */
export const walletSwapIdOf = (provider: WalletProviderId, chain: string, ref: string) => `${provider}:${chain}:${ref}`;

/** A wallet swap id's parts; null for anything else (a Jupiter signature, from a link made before these ids). */
export function parseWalletSwapId(text: string): { provider: WalletProviderId; chain: string; ref: string } | null {
  const [provider, chain, ref, ...rest] = text.split(":");
  return isOneOf(WALLET_PROVIDERS, provider) && chain && ref && rest.length === 0 ? { provider, chain, ref } : null;
}
