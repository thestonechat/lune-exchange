/**
 * An origin-chain refund key: a fresh key the browser makes for one Relay order paid in a chain's native coin without a
 * wallet there. Its address on that chain (secp256k1 → EIP-55 address on EVM chains, ed25519 → base58 on Solana) is
 * where Relay refunds, so only this browser can move what lands there. The secret is 32 random bytes, kept like a NEAR
 * Intents refund key's (unpadded base64url, ./refund-link.ts).
 *
 * A refund goes out as one plain native transfer the browser builds itself (./refund-transfers.ts) from the numbers our
 * API gives (shared/src/contracts/refund.ts) and the address the user typed: it sends the balance less the most the
 * network fee can be, and refuses numbers that make no sense. Loaded only when such a swap starts or its refund is sent.
 */
import { CHAINS } from "@lune-exchange/shared/chains";
import type { RefundPrepared } from "@lune-exchange/shared/contracts/refund";
import * as ed from "@noble/ed25519";
import { keccak_256 } from "@noble/hashes/sha3.js";
import * as secp from "@noble/secp256k1";
import { base58, fromBase58 } from "./base58";
import { secretBytes, toBase64Url } from "./refund-key";
import { fromHex, hexOf, signEvmTransfer, signSolanaTransfer } from "./refund-transfers";

type Curve = "secp256k1" | "ed25519";

/** Solana's key, or an EVM chain's (one we take wallet payments on); null where no refund key can be made. */
const curveOf = (chain: string): Curve | null => (chain === "sol" ? "ed25519" : CHAINS[chain]?.evmChainId ? "secp256k1" : null);

/** EIP-55: a letter of the address is uppercase where the keccak of its lowercase hex has a nibble of 8 or more. */
function checksummed(lowerHex: string): string {
  const hash = hexOf(keccak_256(new TextEncoder().encode(lowerHex)));
  return `0x${Array.from(lowerHex, (c, i) => (Number.parseInt(hash[i] ?? "0", 16) >= 8 ? c.toUpperCase() : c)).join("")}`;
}

async function addressFrom(curve: Curve, secret: Uint8Array): Promise<string> {
  if (curve === "ed25519") return base58(await ed.getPublicKeyAsync(secret));
  const publicKey = secp.getPublicKey(secret, false);
  return checksummed(hexOf(keccak_256(publicKey.subarray(1)).subarray(12)));
}

export async function newOriginRefundKey(chain: string): Promise<{ secret: string; address: string }> {
  const curve = curveOf(chain);
  if (!curve) throw new Error(`No refund key on ${chain}`);
  const secret = curve === "ed25519" ? ed.utils.randomSecretKey() : secp.utils.randomSecretKey();
  return { secret: toBase64Url(secret), address: await addressFrom(curve, secret) };
}

/** The address a secret controls on `chain`; null for a malformed secret or a chain without refund keys. */
export async function addressOf(chain: string, secret: string): Promise<string | null> {
  const curve = curveOf(chain);
  const bytes = secretBytes(secret);
  if (!curve || !bytes || (curve === "secp256k1" && !secp.utils.isValidSecretKey(bytes))) return null;
  return addressFrom(curve, bytes);
}

const sameAddress = (chain: string, a: string, b: string) => (chain === "sol" ? a === b : a.toLowerCase() === b.toLowerCase());

/** The first of `secrets` that controls `address` on `chain`, if any. */
export async function keyFor(chain: string, address: string, secrets: readonly string[]): Promise<string | null> {
  for (const secret of secrets) {
    const controlled = await addressOf(chain, secret);
    if (controlled && sameAddress(chain, controlled, address)) return secret;
  }
  return null;
}

/** An address the transfer can go to: 20 bytes (EIP-55 checked when mixed case) or a 32-byte Solana key. */
function destination(chain: string, to: string): Uint8Array | null {
  if (chain === "sol") {
    const key = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(to) ? fromBase58(to) : null;
    return key?.length === 32 ? key : null;
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) return null;
  const hex = to.slice(2);
  const mixed = hex !== hex.toLowerCase() && hex !== hex.toUpperCase();
  return mixed && checksummed(hex.toLowerCase()) !== to ? null : fromHex(hex.toLowerCase());
}

/** Why a prepared refund must not be signed. */
export type RefundRefusal = "chain" | "address" | "numbers" | "empty" | "fee";

const MAX_GAS = 1_000_000n;
const MAX_UNITS = 1_400_000;
const SIGNATURE_FEE = 5_000n;
const UINT = /^\d{1,30}$/;

/**
 * What the transfer sends (the balance less the most the fee can be) and that fee, or why it must not be signed: the
 * numbers are for another chain or out of any sane range, `to` isn't an address there (or is the key's own), nothing
 * would be left to send, or the fee would take more than a tenth of it.
 */
export function refundAmounts(chain: string, prepared: RefundPrepared, from: string, to: string): { send: bigint; fee: bigint } | RefundRefusal {
  if (!destination(chain, to) || sameAddress(chain, from, to)) return "address";
  let fee: bigint;
  if (prepared.kind === "evm") {
    if (prepared.chainId !== CHAINS[chain]?.evmChainId) return "chain";
    const { gasLimit, maxFeePerGas, maxPriorityFeePerGas, l1Fee } = prepared;
    if (![gasLimit, maxFeePerGas, maxPriorityFeePerGas, l1Fee, prepared.balance].every((n) => UINT.test(n))) return "numbers";
    const gas = BigInt(gasLimit);
    if (gas < 21_000n || gas > MAX_GAS || BigInt(maxPriorityFeePerGas) > BigInt(maxFeePerGas) || !Number.isSafeInteger(prepared.nonce)) return "numbers";
    fee = gas * BigInt(maxFeePerGas) + BigInt(l1Fee);
  } else {
    if (chain !== "sol") return "chain";
    const { computeUnitLimit: units, computeUnitPrice: price } = prepared;
    if (![price, prepared.fee, prepared.balance].every((n) => UINT.test(n)) || !(Number.isSafeInteger(units) && units > 0 && units <= MAX_UNITS))
      return "numbers";
    fee = SIGNATURE_FEE + (BigInt(units) * BigInt(price) + 999_999n) / 1_000_000n;
    if (BigInt(prepared.fee) !== fee || fromBase58(prepared.blockhash)?.length !== 32) return "numbers";
  }
  const balance = BigInt(prepared.balance);
  if (balance <= fee) return "empty";
  if (fee * 10n > balance) return "fee";
  return { send: balance - fee, fee };
}

/**
 * Signs the refund: the whole balance less the most the fee can be, from the key to `to`, on `chain`. Throws when the
 * secret is malformed or `refundAmounts` refuses (check it first to say why). The signed transaction: 0x hex on EVM
 * chains, base64 on Solana.
 */
export async function signRefund(chain: string, secret: string, prepared: RefundPrepared, to: string): Promise<string> {
  const bytes = secretBytes(secret);
  const from = await addressOf(chain, secret);
  const destinationKey = destination(chain, to);
  if (!bytes || !from || !destinationKey) throw new Error("Malformed refund key or address");
  const amounts = refundAmounts(chain, prepared, from, to);
  if (typeof amounts === "string") throw new Error(`Refund refused: ${amounts}`);
  if (prepared.kind === "evm") {
    const transfer = {
      chainId: prepared.chainId,
      nonce: prepared.nonce,
      maxPriorityFeePerGas: BigInt(prepared.maxPriorityFeePerGas),
      maxFeePerGas: BigInt(prepared.maxFeePerGas),
      gasLimit: BigInt(prepared.gasLimit),
      to: destinationKey,
      value: amounts.send,
    };
    return signEvmTransfer(transfer, bytes);
  }
  const transfer = {
    from: await ed.getPublicKeyAsync(bytes),
    to: destinationKey,
    blockhash: fromBase58(prepared.blockhash) ?? new Uint8Array(),
    computeUnitLimit: prepared.computeUnitLimit,
    computeUnitPrice: BigInt(prepared.computeUnitPrice),
    lamports: amounts.send,
  };
  return signSolanaTransfer(transfer, bytes);
}
