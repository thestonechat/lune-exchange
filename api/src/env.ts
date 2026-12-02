/** Server configuration, read once and checked. None of it reaches the browser. See the root .env.example. */
import { PublicKey } from "@solana/web3.js";
import { getAddress, isAddress } from "viem";
import { z } from "zod";

const blankToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);
const optional = <S extends z.ZodType>(schema: S) => z.preprocess(blankToUndefined, schema.optional());
/** "a, b,,c" → ["a", "b", "c"]. */
const list = (normalize: (item: string) => string = (item) => item, fallback = "") =>
  z.preprocess(
    blankToUndefined,
    z
      .string()
      .default(fallback)
      .transform((text) => text.split(",").flatMap((item) => (item.trim() ? [normalize(item.trim())] : []))),
  );

/** A Solana wallet: a base58 ed25519 public key on the curve (one with a private key, so it can sign withdrawals). */
const solanaWallet = z.string().refine((value) => {
  try {
    return PublicKey.isOnCurve(new PublicKey(value).toBytes());
  } catch {
    return false;
  }
}, "must be a Solana wallet address (base58 public key)");

/** An EVM account (0x and 40 hex digits; mixed case must be a valid EIP-55 checksum), kept checksummed. */
const evmWallet = z
  .string()
  .refine((value) => isAddress(value, { strict: true }) && !/^0x0{40}$/i.test(value), "must be an EVM address (0x…, EIP-55 if mixed case)")
  .transform((value) => getAddress(value));

const envSchema = z.object({
  PORT: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65_535).default(3201)),
  /** Browser origins allowed to call the API. */
  CORS_ORIGINS: list((origin) => origin.replace(/\/$/, ""), "http://localhost:3200,http://127.0.0.1:3200"),
  /** The header our proxy puts the client's IP in (x-real-ip on Vercel, cf-connecting-ip on Cloudflare). Unset: the socket's. */
  CLIENT_IP_HEADER: optional(z.string()),
  ONECLICK_API_KEY: optional(z.string()),
  ONECLICK_URL: z.preprocess(blankToUndefined, z.url().default("https://1click.chaindefuser.com")),
  FEE_BPS: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).max(100).default(5)),
  /**
   * Lune's one fee wallet, a Solana address. Jupiter pays into its token accounts; 1Click into its NEAR Intents account
   * (see feeIntentsAccount). Unset: no fee anywhere.
   */
  FEE_WALLET: optional(solanaWallet),
  SOLANA_RPC_URL: z.preprocess(blankToUndefined, z.url().default("https://api.mainnet-beta.solana.com")),
  /** NEAR mainnet RPC, for free view calls: what a refund key's NEAR Intents account holds. */
  NEAR_RPC_URL: z.preprocess(blankToUndefined, z.url().default("https://free.rpc.fastnear.com")),
  JUPITER_API_KEY: optional(z.string()),
  /**
   * Lune's fee wallet on EVM chains: where Relay accrues our fee (claimed through Relay), KyberSwap pays it in the swap
   * itself and Mayan on EVM-source swaps. Unset: no fee on those routes.
   */
  EVM_FEE_WALLET: optional(evmWallet),
  /** Relay: optional. With it, /quote/v3 and deposit-address status by address; without it, the keyless endpoints. */
  RELAY_API_KEY: optional(z.string()),
  /** KyberSwap: optional key for the partner gateway's higher limits. Keyless: the public aggregator (a few calls a second). */
  KYBER_API_KEY: optional(z.string()),
  /** Mayan: optional key for a higher per-IP limit on its price API. */
  MAYAN_API_KEY: optional(z.string()),
  /**
   * Signs the order links of providers that keep nothing to look an order up by before its deposit (Relay), so a link
   * can't be altered to show another deposit address. At least 32 characters. Unset: Relay deposit routes are off.
   */
  ORDER_SECRET: optional(z.string().min(32)),
  /** Where the OFAC SDN list is downloaded from (see sanctions.ts), and addresses to refuse on top of it. */
  SANCTIONS_URL: z.preprocess(blankToUndefined, z.url().default("https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML")),
  SANCTIONS_EXTRA: list(),
  /** ISO 3166 countries ("CU") and subdivisions ("UA-43") to refuse. Empty: no geo-block. See geo.ts. */
  GEO_BLOCK: list((code) => code.toUpperCase()),
  GEO_COUNTRY_HEADER: optional(z.string()),
  GEO_REGION_HEADER: optional(z.string()),
});
export type Env = z.infer<typeof envSchema>;

/** Parses a set of variables. Name the bad keys only: a value may be a secret. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) throw new Error(`Invalid server env: ${parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`);
  return parsed.data;
}

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  cached = parseEnv(process.env);
  if (!cached.ONECLICK_API_KEY) console.warn("ONECLICK_API_KEY is not set: 1Click adds 25 bps to every swap.");
  return cached;
}

/** The fee actually charged: none without somewhere to pay it. */
export const feeBps = () => (env().FEE_WALLET ? env().FEE_BPS : 0);

/** The fee on routes paid to an EVM wallet (Relay, KyberSwap, Mayan from EVM): its bps and where, or null for none. */
export function evmFee(): { bps: number; wallet: string } | null {
  const { EVM_FEE_WALLET, FEE_BPS } = env();
  return EVM_FEE_WALLET && FEE_BPS > 0 ? { bps: FEE_BPS, wallet: EVM_FEE_WALLET } : null;
}

/**
 * A Solana wallet's NEAR Intents account: the implicit account of its ed25519 key, the public key in lowercase hex.
 * Fees paid there are a balance the wallet itself controls, withdrawn by signing with it.
 */
export const intentsAccountOf = (wallet: string) => Buffer.from(new PublicKey(wallet).toBytes()).toString("hex");
