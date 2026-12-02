/** Everything may be crawled; the sitemap lists what's meant for search (pages built in the browser say noindex). */
import type { APIRoute } from "astro";

export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n${site ? `\nSitemap: ${new URL("/sitemap.xml", site).href}\n` : ""}`, {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
