import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { ApiErrorBody } from "@lune-exchange/shared/contracts/quote";
import { createApp } from "./app";
import * as envModule from "./env";
import * as sanctions from "./sanctions";

afterEach(() => mock.restore());

const SANCTIONED = "0x1CAb8177ACe78b1B6B1c393371F4f2dCAE40CbEB";
const SWAP = { from: "nep141:sol.omft.near", to: "nep141:btc.omft.near", amount: "100000000" };

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  createApp().request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

const errorOf = async (response: Response) => ({ status: response.status, ...((await response.json()) as { error: ApiErrorBody }).error });

describe("routes", () => {
  test("an invalid body answers 400 in the shared error shape", async () => {
    const response = await post("/quote", { from: "x" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await errorOf(response)).toEqual({ status: 400, code: "invalid_request", message: "This request is not valid." });
  });

  test("a sanctioned address is refused before anything is quoted", async () => {
    sanctions.setSanctioned([SANCTIONED]);
    const fetching = spyOn(globalThis, "fetch");
    const response = await post("/quote", { ...SWAP, recipient: SANCTIONED.toLowerCase() });
    expect(await errorOf(response)).toEqual({ status: 403, code: "restricted", message: "We can't swap with this address." });
    expect(fetching).not.toHaveBeenCalled();
  });

  test("every connected wallet is screened, the EVM one too", async () => {
    sanctions.setSanctioned([SANCTIONED]);
    const fetching = spyOn(globalThis, "fetch");
    const wallets = ["4N5X36bCZM2T6VNAR8MYLDuZcLc5gyicnMPNuchBST1E", SANCTIONED.toLowerCase()];
    expect(await errorOf(await post("/quote", { ...SWAP, wallets }))).toMatchObject({ status: 403, code: "restricted" });
    expect(await errorOf(await post("/evm/deposit", { id: "0x2Cf1E1A7C3D5bF0e4B7aF1D9e2b3C4d5E6f70819", owner: SANCTIONED }))).toMatchObject({
      status: 403,
      code: "restricted",
    });
    expect(fetching).not.toHaveBeenCalled();
    expect((await post("/quote", { ...SWAP, wallets: ["a", "b", "c"] })).status).toBe(400);
  });

  test("orders wait for the sanctions list, and are refused if it can't load", async () => {
    sanctions.setSanctioned(null);
    spyOn(console, "error").mockImplementation(() => {});
    const fetching = spyOn(globalThis, "fetch").mockImplementation((async (_url: string | URL | Request): Promise<Response> => {
      throw new Error("offline");
    }) as typeof fetch);
    const response = await post("/order", {
      ...SWAP,
      recipient: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
      refundTo: "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi",
    });
    expect(await errorOf(response)).toMatchObject({ status: 503, code: "unavailable" });
    // Only the list was asked for: no provider.
    expect(fetching.mock.calls.map(([url]) => String(url))).toEqual([envModule.env().SANCTIONS_URL]);
  });

  test("geo-block refuses blocked regions on swap routes only", async () => {
    spyOn(envModule, "env").mockReturnValue(envModule.parseEnv({ GEO_BLOCK: "CU, ua-43" }));
    const crimea = { "x-vercel-ip-country": "UA", "x-vercel-ip-country-region": "43" };
    expect(await errorOf(await post("/quote", SWAP, crimea))).toEqual({
      status: 403,
      code: "restricted",
      message: "Lune Exchange isn't available in your region.",
    });
    expect((await post("/jupiter/swap", SWAP, { "cf-ipcountry": "CU" })).status).toBe(403);
    expect((await post("/quote", { from: "x" }, { "x-vercel-ip-country": "UA", "x-vercel-ip-country-region": "30" })).status).toBe(400);
    expect((await createApp().request("/health", { headers: crimea })).status).toBe(200);
  });

  test("rate limits per client", async () => {
    spyOn(envModule, "env").mockReturnValue(envModule.parseEnv({ CLIENT_IP_HEADER: "x-real-ip" }));
    const send = (ip: string) => post("/order/deposit", {}, { "x-real-ip": ip });
    for (let i = 0; i < 20; i++) expect((await send("203.0.113.7")).status).toBe(400);
    expect(await errorOf(await send("203.0.113.7"))).toMatchObject({ status: 429, code: "rate_limited" });
    expect((await send("203.0.113.8")).status).toBe(400);
  });

  test("unknown paths answer 404 in the same shape", async () => {
    expect(await errorOf(await createApp().request("/nope"))).toMatchObject({ status: 404, code: "not_found" });
  });
});
