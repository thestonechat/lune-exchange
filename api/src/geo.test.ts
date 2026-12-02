import { describe, expect, test } from "bun:test";
import { originOf } from "./geo";

describe("originOf", () => {
  test("reads Vercel's and Cloudflare's headers, region as ISO 3166-2", () => {
    expect(originOf(new Headers({ "x-vercel-ip-country": "ua", "x-vercel-ip-country-region": "43" }))).toEqual(["UA", "UA-43"]);
    expect(originOf(new Headers({ "cf-ipcountry": "CU" }))).toEqual(["CU"]);
    expect(originOf(new Headers({ "cf-ipcountry": "UA", "cf-region-code": "UA-14" }))).toEqual(["UA", "UA-14"]);
    expect(originOf(new Headers())).toEqual([]);
  });

  test("configured headers replace the defaults", () => {
    const headers = new Headers({ "x-country": "IR", "x-vercel-ip-country": "US", "x-region": "07" });
    expect(originOf(headers, "x-country", "x-region")).toEqual(["IR", "IR-07"]);
    expect(originOf(headers, "x-missing")).toEqual([]);
  });
});
