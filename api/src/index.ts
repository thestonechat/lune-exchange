/** The API server: `bun src/index.ts` from api/ (the scripts load the root .env). */
import { createApp } from "./app";
import { env } from "./env";
import { startSanctionsRefresh } from "./sanctions";

startSanctionsRefresh();
const { PORT } = env();
console.info(`Lune Exchange API on :${PORT}`);

export default { port: PORT, fetch: createApp().fetch };
