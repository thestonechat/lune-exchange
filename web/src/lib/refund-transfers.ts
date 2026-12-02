/**
 * The two transfers an origin-chain refund key signs (./origin-refund-key.ts), built byte by byte so no wallet library
 * ships: an EIP-1559 native transfer (EIP-2718 type 2, RLP) and a legacy Solana transaction holding a compute budget
 * and one System Program transfer. Neither carries anything else; the API decodes both again before relaying them.
 */
import * as ed from "@noble/ed25519";
import { keccak_256 } from "@noble/hashes/sha3.js";
import * as secp from "@noble/secp256k1";

export const hexOf = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A non-negative integer as RLP wants it: big-endian, no leading zeros (zero is empty). */
function uint(value: bigint): Uint8Array {
  if (value < 0n) throw new RangeError("Negative");
  const hex = value === 0n ? "" : value.toString(16);
  return fromHex(hex.length % 2 ? `0${hex}` : hex);
}

type Rlp = Uint8Array | Rlp[];

/** Recursive Length Prefix (Ethereum Yellow Paper, appendix B). */
function rlp(item: Rlp): Uint8Array {
  const length = (offset: number, n: number) => {
    if (n < 56) return Uint8Array.of(offset + n);
    const size = uint(BigInt(n));
    return Uint8Array.of(offset + 55 + size.length, ...size);
  };
  if (item instanceof Uint8Array) return item.length === 1 && (item[0] ?? 0) < 0x80 ? item : concat(length(0x80, item.length), item);
  const body = concat(...item.map(rlp));
  return concat(length(0xc0, body.length), body);
}

export type EvmTransfer = {
  chainId: number;
  nonce: number;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  /** 20 bytes. */
  to: Uint8Array;
  value: bigint;
};

/** Signs an EIP-1559 transfer with no data and no access list: the raw transaction, as 0x hex. */
export async function signEvmTransfer(tx: EvmTransfer, secret: Uint8Array): Promise<string> {
  if (tx.to.length !== 20) throw new Error("Not an EVM address");
  const fields: Rlp[] = [
    uint(BigInt(tx.chainId)),
    uint(BigInt(tx.nonce)),
    uint(tx.maxPriorityFeePerGas),
    uint(tx.maxFeePerGas),
    uint(tx.gasLimit),
    tx.to,
    uint(tx.value),
    new Uint8Array(),
    [],
  ];
  const type = Uint8Array.of(2);
  const signature = await secp.signAsync(keccak_256(concat(type, rlp(fields))), secret, { prehash: false, format: "recovered" });
  const r = BigInt(`0x${hexOf(signature.subarray(1, 33))}`);
  const s = BigInt(`0x${hexOf(signature.subarray(33))}`);
  return `0x${hexOf(concat(type, rlp([...fields, uint(BigInt(signature[0] ?? 0)), uint(r), uint(s)])))}`;
}

export type SolanaTransfer = {
  /** 32-byte public keys and blockhash. */
  from: Uint8Array;
  to: Uint8Array;
  blockhash: Uint8Array;
  computeUnitLimit: number;
  /** Micro-lamports per compute unit. */
  computeUnitPrice: bigint;
  lamports: bigint;
};

const SYSTEM_PROGRAM = new Uint8Array(32);
/** ComputeBudget111111111111111111111111111111 */
const COMPUTE_BUDGET = fromHex("0306466fe5211732ffecadba72c39be7bc8ce5bbc5f7126b2c439b3a40000000");

const le = (bits: 32 | 64, value: bigint | number) => {
  const view = new DataView(new ArrayBuffer(bits / 8));
  if (bits === 32) view.setUint32(0, Number(value), true);
  else view.setBigUint64(0, BigInt(value), true);
  return new Uint8Array(view.buffer);
};

/**
 * A legacy message: the key pays and signs; accounts [key, to, System Program, Compute Budget]; instructions: unit
 * limit, unit price, then the transfer (System Program instruction 2). Every count is below 128, so each fits one byte.
 */
export function solanaTransferMessage(t: SolanaTransfer): Uint8Array {
  if ([t.from, t.to, t.blockhash].some((key) => key.length !== 32)) throw new Error("Not a Solana key");
  const instruction = (program: number, accounts: number[], data: Uint8Array) => Uint8Array.of(program, accounts.length, ...accounts, data.length, ...data);
  return concat(
    Uint8Array.of(1, 0, 2, 4),
    t.from,
    t.to,
    SYSTEM_PROGRAM,
    COMPUTE_BUDGET,
    t.blockhash,
    Uint8Array.of(3),
    instruction(3, [], concat(Uint8Array.of(2), le(32, t.computeUnitLimit))),
    instruction(3, [], concat(Uint8Array.of(3), le(64, t.computeUnitPrice))),
    instruction(2, [0, 1], concat(le(32, 2), le(64, t.lamports))),
  );
}

/** Signs it with the key: the wire transaction (one signature, then the message), as base64. */
export async function signSolanaTransfer(t: SolanaTransfer, secret: Uint8Array): Promise<string> {
  const message = solanaTransferMessage(t);
  const wire = concat(Uint8Array.of(1), await ed.signAsync(message, secret), message);
  return btoa(String.fromCharCode(...wire));
}
