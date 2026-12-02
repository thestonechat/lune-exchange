import { z } from "zod";

/** Base units as a decimal string ("100000000"). */
export const baseUnitsSchema = z.string().regex(/^\d+$/, "Expected an integer amount in base units");
/** An amount to swap: at least 1 base unit, at most 2^128 (tokens with 24 decimals are large numbers). */
export const positiveBaseUnitsSchema = baseUnitsSchema.refine((value) => value.length <= 39 && BigInt(value) > 0n, "Expected a positive amount");

/** A chain as the picker shows it. `id` is 1Click's `blockchain` ("sol", "base", "btc"…). */
export const chainSchema = z.object({ id: z.string(), name: z.string(), icon: z.url().nullable() });
export type Chain = z.infer<typeof chainSchema>;

export const tokenSchema = z.object({
  /** 1Click's asset id: "nep141:sol.omft.near". The key for everything. */
  assetId: z.string().min(1),
  symbol: z.string(),
  name: z.string(),
  decimals: z.number().int().min(0).max(30),
  chain: chainSchema,
  /** The token's contract on its chain (an SPL mint, an ERC-20); null for a chain's native coin. */
  contract: z.string().nullable(),
  /** USD price as 1Click values it; null when it has none. */
  priceUsd: z.number().nullable(),
  icon: z.url().nullable(),
});
export type Token = z.infer<typeof tokenSchema>;

export const tokenListSchema = z.array(tokenSchema);

/** An amount that says which token it is in. */
export const moneySchema = z.object({ token: tokenSchema, amount: baseUnitsSchema });
export type Money = z.infer<typeof moneySchema>;
