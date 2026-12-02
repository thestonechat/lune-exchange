/**
 * Optional geo-block for embargoed regions (GEO_BLOCK, e.g. "CU,IR,KP,SY,UA-43,UA-14,UA-09"). The country and region
 * come from the headers the hosting edge sets: Vercel (x-vercel-ip-country, x-vercel-ip-country-region) or Cloudflare
 * (cf-ipcountry, and cf-region-code with its visitor location headers on), or the ones named by GEO_COUNTRY_HEADER /
 * GEO_REGION_HEADER. A request without them passes: the block is only as good as the edge in front.
 */
import { createMiddleware } from "hono/factory";
import { env } from "./env";
import { ApiFailure } from "./http";

const COUNTRY_HEADERS = ["x-vercel-ip-country", "cf-ipcountry"];
const REGION_HEADERS = ["x-vercel-ip-country-region", "cf-region-code"];

const first = (headers: Headers, names: readonly string[]) => names.map((name) => headers.get(name)?.trim().toUpperCase()).find(Boolean);

/** The ISO codes a request comes from: its country ("UA") and subdivision ("UA-43"), as far as the edge knows. */
export function originOf(headers: Headers, countryHeader?: string, regionHeader?: string): string[] {
  const country = first(headers, countryHeader ? [countryHeader] : COUNTRY_HEADERS);
  if (!country) return [];
  const region = first(headers, regionHeader ? [regionHeader] : REGION_HEADERS);
  return region ? [country, region.includes("-") ? region : `${country}-${region}`] : [country];
}

export const geoBlock = createMiddleware(async (c, next) => {
  const { GEO_BLOCK, GEO_COUNTRY_HEADER, GEO_REGION_HEADER } = env();
  if (GEO_BLOCK.length > 0 && originOf(c.req.raw.headers, GEO_COUNTRY_HEADER, GEO_REGION_HEADER).some((code) => GEO_BLOCK.includes(code)))
    throw new ApiFailure("restricted", "Lune Exchange isn't available in your region.");
  await next();
});
