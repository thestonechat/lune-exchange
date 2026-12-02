import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as envModule from "../env";
import { canSign, readToken, signToken } from "./order-token";

const SECRET = "a-test-secret-that-is-long-enough-1234";
const stubEnv = (ORDER_SECRET: string | null = SECRET) =>
  spyOn(envModule, "env").mockReturnValue({ ...envModule.parseEnv({}), ORDER_SECRET: ORDER_SECRET ?? undefined });

afterEach(() => mock.restore());

const PAYLOAD = [1, "0xd1D2f560e267f2e8EaB4da761f72b52fFeE47927", "100000000000000000"];

describe("order tokens", () => {
  test("a token reads back as its payload, for its own purpose only", () => {
    stubEnv();
    const token = signToken("relay", PAYLOAD);
    expect(token).toMatch(/^[\w-]+\.[\w-]{43}$/);
    expect(readToken("relay", token)).toEqual(PAYLOAD);
    expect(readToken("mayan", token)).toBeNull();
  });

  test("an altered payload or MAC is refused", () => {
    stubEnv();
    const token = signToken("relay", PAYLOAD);
    const [body, signature] = token.split(".") as [string, string];
    const other = Buffer.from(JSON.stringify([1, "0x0000000000000000000000000000000000000002", "1"])).toString("base64url");
    expect(readToken("relay", `${other}.${signature}`)).toBeNull();
    const flipped = `${signature.slice(0, -2)}${signature.endsWith("AA") ? "AB" : "AA"}`;
    expect(readToken("relay", `${body}.${flipped}`)).toBeNull();
    expect(readToken("relay", `${body}.${signature.slice(0, -4)}`)).toBeNull();
    expect(readToken("relay", `${body}.${signature}.extra`)).toBeNull();
    expect(readToken("relay", body)).toBeNull();
  });

  test("another secret can't read it, and without a secret nothing is signed or read", () => {
    stubEnv();
    const token = signToken("relay", PAYLOAD);
    mock.restore();
    stubEnv("another-secret-that-is-long-enough-12345");
    expect(readToken("relay", token)).toBeNull();
    mock.restore();
    stubEnv(null);
    expect(canSign()).toBe(false);
    expect(readToken("relay", token)).toBeNull();
    expect(() => signToken("relay", PAYLOAD)).toThrow();
  });
});
