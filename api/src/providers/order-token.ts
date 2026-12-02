/**
 * Signed order links, for providers that keep nothing we can look an order up by before its deposit (Relay): the
 * order's terms travel in its id, and an HMAC-SHA256 with ORDER_SECRET proves we wrote them, so a link can't be
 * altered to show another deposit address or recipient. We still store nothing.
 *
 * A token is `<payload>.<mac>`, both base64url: the payload is the JSON the provider passed, the MAC covers it and the
 * provider's name, so one provider's token never reads as another's.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env";

const mac = (secret: string, purpose: string, body: string) => createHmac("sha256", secret).update(`${purpose}.${body}`).digest();

/** Whether signed links can be made (ORDER_SECRET is set). */
export const canSign = () => !!env().ORDER_SECRET;

/** `payload` as a signed token for `purpose` (the provider). Throws without ORDER_SECRET: check `canSign()` first. */
export function signToken(purpose: string, payload: unknown): string {
  const secret = env().ORDER_SECRET;
  if (!secret) throw new Error("ORDER_SECRET is not set");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${mac(secret, purpose, body).toString("base64url")}`;
}

/** The payload of a token we signed for `purpose`, or null for anything else (altered, another purpose, no secret). */
export function readToken(purpose: string, token: string): unknown {
  const secret = env().ORDER_SECRET;
  const [body, signature, ...rest] = token.split(".");
  if (!secret || !body || !signature || rest.length > 0) return null;
  const expected = mac(secret, purpose, body);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
