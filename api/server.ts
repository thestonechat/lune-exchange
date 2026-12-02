/**
 * Vercel's entrypoint. Its Hono preset serves the first of app/index/server.ts, then src/app/index/server.ts, that
 * imports "hono", which would be src/app.ts (no default export). The server itself is src/index.ts.
 */
import type { Hono } from "hono";
import server from "./src/index";

export default server satisfies { fetch: Hono["fetch"] };
