/** The pages meant for search: home, the curated swap pages, and the legal pages. Built at deploy, from `site` (none: empty). */
import type { APIRoute } from "astro";
import { CURATED } from "@/components/pair/pairs";

const PATHS = ["/", ...CURATED.map((pair) => `/swap/${pair.slug}`), "/terms", "/privacy"];

export const GET: APIRoute = ({ site }) => {
  const urls = site ? PATHS.map((path) => `  <url><loc>${new URL(path, site).href}</loc></url>`).join("\n") : "";
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`, {
    headers: { "content-type": "application/xml; charset=utf-8" },
  });
};
