import type { IncomingMessage, ServerResponse } from "node:http";
import react from "@astrojs/react";
import { canonicalSwapPath } from "@lune-exchange/shared/swap-slugs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";
import { CURATED_SLUGS } from "./src/components/pair/pairs";

/** `bun run dev` and `bun run preview` reach the API (../api, Hono on :3201, or `API_PROXY`) at same-origin /api. */
const proxy = {
  "/api": { target: process.env.API_PROXY || "http://localhost:3201", changeOrigin: true, rewrite: (path: string) => path.replace(/^\/api/, "") },
};

/**
 * `bun run dev` routes swap pages as the host does (`middleware.ts` and `vercel.json`): another spelling of a pair
 * redirects to its canonical path, and a pair without a curated page gets the one built in the browser. (`astro
 * preview` drops Vite plugins for a static site, so there only the curated pages and `/swap` itself resolve.)
 */
const swapRoutes = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (!/^\/swap(\/|$)/.test(url.pathname)) return next();
  const canonical = canonicalSwapPath(url.pathname);
  if (canonical && canonical !== url.pathname) {
    res.writeHead(301, { location: `${canonical}${url.search}` }).end();
    return;
  }
  if (!CURATED_SLUGS.has(url.pathname.slice("/swap/".length))) req.url = `/swap/${url.search}`;
  next();
};

/**
 * The site's public origin, for canonical links, og:url, the sitemap and robots.txt. Previews canonicalise to it too;
 * a fork sets `SITE_URL` to its own.
 */
const site = process.env.SITE_URL || "https://lune.exchange";

/** Self-hosted from the @fontsource packages (nothing fetched at build): latin only, swap, metric-matched fallbacks. */
const local = fontProviders.local();
const latin = (file: string, weight: string, style: "normal" | "italic" = "normal") => ({ src: [file] as [string], weight, style });

export default defineConfig({
  site,
  devToolbar: { enabled: false },
  integrations: [react()],
  // One small page: inline its CSS so nothing blocks the first paint.
  build: { inlineStylesheets: "always" },
  fonts: [
    {
      provider: local,
      name: "Geist",
      cssVariable: "--font-geist",
      fallbacks: ["sans-serif"],
      options: { variants: [latin("@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", "100 900")] },
    },
    {
      provider: local,
      name: "Geist Mono",
      cssVariable: "--font-geist-mono",
      fallbacks: ["monospace"],
      options: { variants: [latin("@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2", "100 900")] },
    },
    {
      provider: local,
      name: "Instrument Serif",
      cssVariable: "--font-instrument-serif",
      fallbacks: ["serif"],
      options: {
        variants: [
          latin("@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2", "400"),
          latin("@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2", "400", "italic"),
        ],
      },
    },
  ],
  vite: {
    plugins: [
      tailwindcss(),
      {
        name: "lune-swap-pages",
        configureServer: (server) => void server.middlewares.use(swapRoutes),
      },
    ],
    server: { proxy },
    preview: { proxy },
  },
});
