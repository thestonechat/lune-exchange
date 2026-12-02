/**
 * A refund key: a fresh ed25519 key the browser makes for one order. Its NEAR Intents account is its public key in
 * lowercase hex (an implicit account: the key controls it with nothing to register), so 1Click can refund into it and
 * only this browser can move what lands there. The secret travels as unpadded base64url (see ./refund-link.ts).
 *
 * A claim (shared/src/contracts/claim.ts) comes back as a transfer to sign. `checkClaim` reads it first: the browser
 * signs only one transfer, of exactly the refund, from this key, into the deposit address of the claim it was given,
 * which is for the address the user typed and refunds back to this key. That the deposit address is 1Click's own is
 * taken from our API (it relays 1Click's answer). Loaded only when a swap starts or a refund is claimed.
 */
import type { Claim, SignedIntent } from "@lune-exchange/shared/contracts/claim";
import * as ed from "@noble/ed25519";
import { base58 } from "./base58";

const VERIFIER = "intents.near";
/** 1Click's transfers are good for about 3 days; anything much longer is not one of theirs. */
const MAX_DEADLINE_MS = 7 * 24 * 3_600_000;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export function secretBytes(secret: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  const binary = atob(secret.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function newRefundKey(): Promise<{ secret: string; account: string }> {
  const secret = ed.utils.randomSecretKey();
  return { secret: toBase64Url(secret), account: hex(await ed.getPublicKeyAsync(secret)) };
}

/** The NEAR Intents account a secret controls; null for a malformed one. */
export async function accountOf(secret: string): Promise<string | null> {
  const bytes = secretBytes(secret);
  return bytes ? hex(await ed.getPublicKeyAsync(bytes)) : null;
}

/** The first of `secrets` that controls `account`, if any. */
export async function keyFor(account: string, secrets: readonly string[]): Promise<string | null> {
  for (const secret of secrets) if ((await accountOf(secret)) === account) return secret;
  return null;
}

/** Signs a payload as NEAR Intents' `raw_ed25519` standard: ed25519 over its UTF-8 bytes, no hashing. */
export async function signIntent(secret: string, payload: string): Promise<SignedIntent> {
  const bytes = secretBytes(secret);
  if (!bytes) throw new Error("Malformed refund key");
  const [publicKey, signature] = await Promise.all([ed.getPublicKeyAsync(bytes), ed.signAsync(new TextEncoder().encode(payload), bytes)]);
  return { standard: "raw_ed25519", payload, public_key: `ed25519:${base58(publicKey)}`, signature: `ed25519:${base58(signature)}` };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const keysAre = (value: Record<string, unknown>, allowed: readonly string[], required = allowed) =>
  Object.keys(value).every((k) => allowed.includes(k)) && required.every((k) => k in value);

/** Keys a payload must name exactly once: with no escapes allowed either, the contract can't read it differently. */
const SINGLE = ["signer_id", "verifying_contract", "deadline", "nonce", "intents", "intent", "receiver_id", "tokens"];
const once = (text: string, key: string) => text.split(`"${key}"`).length === 2;

/**
 * Why a claim's transfer must not be signed, or null when it does exactly what was asked: the claim sends `amount` of
 * `asset` as `to` to the pasted address and refunds back to this key; the payload is one `transfer` by this account on
 * intents.near, of exactly that amount and nothing else, into the claim's deposit address, and still in time.
 */
export function checkClaim(
  claim: Claim,
  want: { account: string; asset: string; to: string; amount: string; recipient: string },
  now = Date.now(),
): string | null {
  const { order, intent } = claim;
  if (order.recipient !== want.recipient) return "recipient";
  if (order.refundTo !== want.account || order.refundType !== "intents") return "refund";
  if (order.send.token.assetId !== want.asset || order.send.amount !== want.amount || order.receive.token.assetId !== want.to) return "order";
  if (intent.standard !== "raw_ed25519") return "standard";
  if (intent.payload.includes("\\") || ![...SINGLE, want.asset].every((key) => once(intent.payload, key))) return "payload";
  let payload: unknown;
  try {
    payload = JSON.parse(intent.payload);
  } catch {
    return "payload";
  }
  if (!isRecord(payload) || !keysAre(payload, ["signer_id", "verifying_contract", "deadline", "nonce", "intents"])) return "payload";
  if (payload.signer_id !== want.account) return "signer";
  if (payload.verifying_contract !== VERIFIER) return "contract";
  const deadline = typeof payload.deadline === "string" ? Date.parse(payload.deadline) : Number.NaN;
  if (!(deadline > now && deadline < now + MAX_DEADLINE_MS)) return "deadline";
  if (typeof payload.nonce !== "string") return "nonce";
  if (!Array.isArray(payload.intents) || payload.intents.length !== 1) return "intents";
  const [transfer] = payload.intents;
  if (
    !isRecord(transfer) ||
    transfer.intent !== "transfer" ||
    !keysAre(transfer, ["intent", "receiver_id", "tokens", "memo"], ["intent", "receiver_id", "tokens"])
  )
    return "intent";
  if (transfer.memo !== undefined && typeof transfer.memo !== "string") return "intent";
  if (transfer.receiver_id !== order.deposit.address) return "receiver";
  if (!isRecord(transfer.tokens) || !keysAre(transfer.tokens, [want.asset]) || transfer.tokens[want.asset] !== want.amount) return "tokens";
  return null;
}
