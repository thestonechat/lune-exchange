import { describe, expect, test } from "bun:test";
import type { Claim } from "@lune-exchange/shared/contracts/claim";
import { BTC, quote, SOL } from "@lune-exchange/shared/fixtures";
import * as ed from "@noble/ed25519";
import { accountOf, checkClaim, keyFor, newRefundKey, signIntent } from "./refund-key";

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const fromBase58 = (text: string, length: number) => {
  let n = 0n;
  for (const c of text) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  return fromHex(n.toString(16).padStart(length * 2, "0"));
};

// RFC 8032, test 1: this secret's public key.
const RFC_SECRET = Buffer.from(fromHex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")).toString("base64url");
const RFC_ACCOUNT = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";

describe("refund keys", () => {
  test("a new key: 32 random bytes as base64url, its account the public key in lowercase hex", async () => {
    const a = await newRefundKey();
    const b = await newRefundKey();
    expect(a.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.account).toMatch(/^[0-9a-f]{64}$/);
    expect(a.secret).not.toBe(b.secret);
    expect(await accountOf(a.secret)).toBe(a.account);
  });

  test("the account matches RFC 8032's vector; malformed secrets have none", async () => {
    expect(await accountOf(RFC_SECRET)).toBe(RFC_ACCOUNT);
    expect(await accountOf("short")).toBeNull();
    expect(await accountOf(`${RFC_SECRET.slice(0, -1)}+`)).toBeNull();
  });

  test("the key for an account is the one that controls it", async () => {
    const other = await newRefundKey();
    expect(await keyFor(RFC_ACCOUNT, [other.secret, RFC_SECRET])).toBe(RFC_SECRET);
    expect(await keyFor(RFC_ACCOUNT, [other.secret])).toBeNull();
    expect(await keyFor(RFC_ACCOUNT, [])).toBeNull();
  });

  test("signs the payload's UTF-8 bytes as raw_ed25519, keys and signatures in base58", async () => {
    const payload = '{"signer_id":"x","note":"é"}';
    const signed = await signIntent(RFC_SECRET, payload);
    expect(signed).toMatchObject({ standard: "raw_ed25519", payload });
    expect(signed.public_key).toMatch(/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/);
    const publicKey = fromBase58(signed.public_key.slice(8), 32);
    expect(Buffer.from(publicKey).toString("hex")).toBe(RFC_ACCOUNT);
    const signature = fromBase58(signed.signature.slice(8), 64);
    expect(await ed.verifyAsync(signature, new TextEncoder().encode(payload), publicKey)).toBe(true);
    await expect(signIntent("nope", payload)).rejects.toThrow();
  });
});

describe("checkClaim", () => {
  const NOW = Date.parse("2026-11-30T10:00:00.000Z");
  const ACCOUNT = RFC_ACCOUNT;
  const DEPOSIT = "f1ec609d076587bb7b92939c38f22b48235c71282a9e1a3fb6c5857a801e5c88";
  const RECIPIENT = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
  const WANT = { account: ACCOUNT, asset: BTC.assetId, to: BTC.assetId, amount: "8397", recipient: RECIPIENT };
  const transfer = { intent: "transfer", receiver_id: DEPOSIT, tokens: { [BTC.assetId]: "8397" } };
  const body = { verifying_contract: "intents.near", signer_id: ACCOUNT, deadline: "2026-12-03T09:21:42.308Z", nonce: "Vij2xgAlKBKz", intents: [transfer] };
  const claim = (payload: unknown = body, order: Partial<Claim["order"]> = {}): Claim => ({
    order: {
      ...quote([BTC, "8397"], [BTC, "6897"]),
      id: `near-intents:${DEPOSIT}`,
      provider: "near-intents",
      deposit: { address: DEPOSIT, memo: null, deadline: "2026-11-30T10:10:00.000Z" },
      recipient: RECIPIENT,
      refundTo: ACCOUNT,
      refundType: "intents",
      signature: "ed25519:sig",
      ...order,
    },
    intent: { standard: "raw_ed25519", payload: typeof payload === "string" ? payload : JSON.stringify(payload) },
  });
  const check = (c: Claim) => checkClaim(c, WANT, NOW);
  const withTransfer = (changes: Record<string, unknown>) => ({ ...body, intents: [{ ...transfer, ...changes }] });

  test("the transfer 1Click generates passes (its real shape)", () => {
    expect(check(claim())).toBeNull();
    expect(check(claim(withTransfer({ memo: "claim" })))).toBeNull();
  });

  test("a claim for someone else, or refunding elsewhere, is refused", () => {
    expect(check(claim(body, { recipient: "bc1qattacker" }))).toBe("recipient");
    expect(check(claim(body, { refundTo: "a".repeat(64) }))).toBe("refund");
    expect(check(claim(body, { refundType: "origin_chain" }))).toBe("refund");
  });

  test("a claim order for another token, amount or destination is refused", () => {
    expect(check(claim(body, { send: { token: BTC, amount: "8398" } }))).toBe("order");
    expect(check(claim(body, { send: { token: SOL, amount: "8397" } }))).toBe("order");
    expect(check(claim(body, { receive: { token: SOL, amount: "1" } }))).toBe("order");
  });

  test("a payload the contract could read differently is refused: repeated keys, escapes", () => {
    const raw = JSON.stringify(body);
    expect(check(claim(raw.replace('"signer_id":', '"signer_id":"attacker.near","signer_id":')))).toBe("payload");
    expect(check(claim(raw.replace(`{"${BTC.assetId}":"8397"}`, `{"${BTC.assetId}":"8397","${BTC.assetId}":"9999"}`)))).toBe("payload");
    expect(check(claim(raw.replace('"receiver_id":', '"receiver_\\u0069d":"attacker.near","receiver_id":')))).toBe("payload");
    expect(check(claim(withTransfer({ memo: "\\n" })))).toBe("payload");
  });

  test("a payload that sends elsewhere, more, or other tokens is refused", () => {
    expect(check(claim(withTransfer({ receiver_id: "attacker.near" })))).toBe("receiver");
    expect(check(claim(withTransfer({ tokens: { [BTC.assetId]: "8398" } })))).toBe("tokens");
    expect(check(claim(withTransfer({ tokens: { [BTC.assetId]: 8397 } })))).toBe("tokens");
    expect(check(claim(withTransfer({ tokens: { [BTC.assetId]: "8397", "nep141:wrap.near": "1" } })))).toBe("tokens");
    expect(check(claim(withTransfer({ tokens: { "nep141:wrap.near": "8397" } })))).toBe("payload");
    expect(check(claim(withTransfer({ tokens: [] })))).toBe("payload");
    expect(check(claim(withTransfer({ tokens: [BTC.assetId] })))).toBe("tokens");
    expect(check(claim({ ...body, intents: [transfer, { ...transfer, receiver_id: "attacker.near" }] }))).toBe("payload");
    expect(check(claim({ ...body, intents: [] }))).toBe("payload");
    expect(check(claim({ ...body, intents: { 0: transfer } }))).toBe("intents");
  });

  test("another kind of intent, or extra powers, is refused", () => {
    expect(check(claim(withTransfer({ intent: "ft_withdraw" })))).toBe("intent");
    expect(check(claim(withTransfer({ intent: "add_public_key", public_key: "ed25519:x" })))).toBe("intent");
    expect(check(claim(withTransfer({ notification: { msg: "x" } })))).toBe("intent");
    expect(check(claim(withTransfer({ memo: 1 })))).toBe("intent");
    expect(check(claim({ ...body, intents: ["transfer"] }))).toBe("payload");
  });

  test("the wrong signer, contract, an extra field or an expired deadline is refused", () => {
    expect(check(claim({ ...body, signer_id: "attacker.near" }))).toBe("signer");
    expect(check(claim({ ...body, verifying_contract: "evil.near" }))).toBe("contract");
    expect(check(claim({ ...body, deadline: "2026-11-30T09:59:59.000Z" }))).toBe("deadline");
    expect(check(claim({ ...body, deadline: "soon" }))).toBe("deadline");
    expect(check(claim({ ...body, deadline: "2026-12-30T10:00:00.000Z" }))).toBe("deadline");
    expect(check(claim({ ...body, nonce: 7 }))).toBe("nonce");
    expect(check(claim({ ...body, extra: true }))).toBe("payload");
    const { nonce: _, ...noNonce } = body;
    expect(check(claim(noNonce))).toBe("payload");
    expect(check(claim("not json"))).toBe("payload");
    expect(check(claim("[1]"))).toBe("payload");
    expect(check({ ...claim(), intent: { standard: "nep413" as "raw_ed25519", payload: JSON.stringify(body) } })).toBe("standard");
  });
});
