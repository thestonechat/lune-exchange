/**
 * Vercel Routing Middleware (runs at the edge, before the cache, on `/swap/…` only): one URL per pair. Any other
 * spelling of a pair (uppercase, a chain's full name, `eth-eth`, a bare `usdc`) answers 301 with the canonical path,
 * so search engines and shared links settle on one. Everything else passes through: a curated page is a static file,
 * and `vercel.json` rewrites the rest to the page built in the browser (`swap/index.html`), which shows not-found if needed.
 */
import { canonicalSwapPath } from "../shared/src/swap-slugs";

/**
 * Vercel compiles middleware file by file, so the workspace package's exports (TypeScript sources) don't resolve: the
 * import above is a relative path, which Vercel bundles for Edge middleware. On Node.js the compiled files would need
 * explicit extensions on every relative import, so this stays on Edge.
 */
export const config = { runtime: "edge", matcher: ["/swap", "/swap/:path*"] };

export default function middleware(request: Request): Response | undefined {
  const url = new URL(request.url);
  const canonical = canonicalSwapPath(url.pathname);
  if (!canonical || canonical === url.pathname) return undefined;
  url.pathname = canonical;
  return Response.redirect(url, 301);
}
