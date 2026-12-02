/**
 * The HTTP API (endpoints and shapes: shared/src/contracts/quote.ts and wallet.ts). Every failure answers
 * `{ error: { code, message, field? } }`. Swap routes are geo-checked, rate-limited per client, then every address in
 * the request is screened against the sanctions list before anything is quoted or built.
 */
import { claimBalanceQuerySchema, claimQuoteRequestSchema, claimRequestSchema, claimSubmitSchema } from "@lune-exchange/shared/contracts/claim";
import { depositNoticeSchema, orderRequestSchema, quoteRequestSchema } from "@lune-exchange/shared/contracts/quote";
import { refundBalanceQuerySchema, refundPrepareRequestSchema, refundSendSchema } from "@lune-exchange/shared/contracts/refund";
import {
  evmDepositRequestSchema,
  solanaDepositRequestSchema,
  walletStatusQuerySchema,
  walletSwapRequestSchema,
  walletSwapStatusQuerySchema,
} from "@lune-exchange/shared/contracts/wallet";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getConnInfo } from "hono/bun";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { secureHeaders } from "hono/secure-headers";
import { getCatalog } from "./catalog";
import { claimBalance, claimQuote, createClaim, submitClaim } from "./claims";
import { env } from "./env";
import { geoBlock } from "./geo";
import { ApiFailure, clientIp, failureOf, parseBody, parseQuery, rateLimit } from "./http";
import { prepareRefund, refundBalance, sendRefund } from "./refunds";
import { sanctionsLoaded, sanctionsReady, screen } from "./sanctions";
import { createOrder, evmDeposit, noteDeposit, orderStatus, quoteSwap, solanaDeposit, statusQuerySchema, walletStatus, walletSwap } from "./swaps";
import { walletSwapStatus } from "./wallet-swap-status";

type AppEnv = { Variables: { client: string } };

/** The socket's address under Bun.serve; none in tests (app.request). */
const socketIp = (c: Context) => {
  try {
    return getConnInfo(c).remote.address ?? "local";
  } catch {
    return "local";
  }
};

const limit = (bucket: string, perMinute: number) =>
  createMiddleware<AppEnv>(async (c, next) => {
    rateLimit(c.get("client"), bucket, perMinute);
    await next();
  });

/** Routes that can move funds wait for the sanctions list on a cold start (see sanctionsReady) before they screen. */
const listReady = createMiddleware(async (_c, next) => {
  await sanctionsReady();
  await next();
});

export function createApp() {
  const { CORS_ORIGINS, CLIENT_IP_HEADER } = env();
  const app = new Hono<AppEnv>();

  app.use(secureHeaders());
  // One line per request, without bodies, queries or addresses.
  app.use(async (c, next) => {
    const started = Date.now();
    c.set("client", clientIp(c.req.raw.headers, CLIENT_IP_HEADER, socketIp(c)));
    await next();
    if (!c.res.headers.has("cache-control")) c.res.headers.set("cache-control", "no-store");
    console.info(`${c.req.method} ${c.res.status === 404 ? "(unknown)" : c.req.path} ${c.res.status} ${Date.now() - started}ms`);
  });
  app.use(
    cors({
      origin: (origin) => (CORS_ORIGINS.includes(origin.replace(/\/$/, "")) ? origin : null),
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type"],
      maxAge: 86_400,
    }),
  );
  app.use(
    bodyLimit({
      maxSize: 16 * 1024,
      onError: () => {
        throw new ApiFailure("invalid_request", "This request is too large.");
      },
    }),
  );

  app.get("/health", (c) => c.json({ ok: true, sanctions: sanctionsLoaded() }));
  app.get("/tokens", async (c) => {
    c.header("cache-control", "public, s-maxage=60, stale-while-revalidate=300");
    return c.json((await getCatalog()).list);
  });

  app.post("/quote", geoBlock, limit("quote", 90), async (c) => {
    const request = await parseBody(c.req.raw, quoteRequestSchema);
    screen([request.recipient, request.owner, ...(request.wallets ?? [])], "browse");
    return c.json(await quoteSwap(request));
  });
  app.post("/order", geoBlock, limit("order", 20), listReady, async (c) => {
    const request = await parseBody(c.req.raw, orderRequestSchema);
    screen([request.recipient, request.refundTo, request.owner, ...(request.wallets ?? [])], "transact");
    return c.json(await createOrder(request));
  });
  app.get("/order", geoBlock, limit("status", 120), async (c) => c.json(await orderStatus(parseQuery(c.req.raw, statusQuerySchema))));
  app.post("/order/deposit", geoBlock, limit("deposit", 20), async (c) => c.json(await noteDeposit(await parseBody(c.req.raw, depositNoticeSchema))));
  app.post("/solana/deposit", geoBlock, limit("solana-deposit", 20), listReady, async (c) => {
    const { id, owner } = await parseBody(c.req.raw, solanaDepositRequestSchema);
    screen([owner], "transact");
    return c.json(await solanaDeposit(id, owner));
  });
  app.post("/evm/deposit", geoBlock, limit("evm-deposit", 20), listReady, async (c) => {
    const { id, owner } = await parseBody(c.req.raw, evmDepositRequestSchema);
    screen([owner], "transact");
    return c.json(await evmDeposit(id, owner));
  });
  // A swap a connected wallet signs (/jupiter/swap: the older name, still answered).
  for (const path of ["/wallet/swap", "/jupiter/swap"])
    app.post(path, geoBlock, limit("wallet-swap", 30), listReady, async (c) => {
      const request = await parseBody(c.req.raw, walletSwapRequestSchema);
      screen([request.owner, request.recipient], "transact");
      return c.json(await walletSwap(request));
    });
  app.get("/wallet/status", geoBlock, limit("wallet-status", 120), async (c) => c.json(await walletStatus(parseQuery(c.req.raw, walletStatusQuerySchema).id)));
  // Refund claims (shared/src/contracts/claim.ts): only the claim's recipient is a person's address to screen.
  app.get("/claim/balance", geoBlock, limit("claim-balance", 60), async (c) => c.json(await claimBalance(parseQuery(c.req.raw, claimBalanceQuerySchema))));
  app.post("/claim/quote", geoBlock, limit("claim-quote", 60), async (c) => {
    const request = await parseBody(c.req.raw, claimQuoteRequestSchema);
    screen([request.recipient], "browse");
    return c.json(await claimQuote(request));
  });
  app.post("/claim", geoBlock, limit("claim", 20), listReady, async (c) => {
    const request = await parseBody(c.req.raw, claimRequestSchema);
    screen([request.recipient], "transact");
    return c.json(await createClaim(request));
  });
  app.post("/claim/submit", geoBlock, limit("claim-submit", 20), listReady, async (c) =>
    c.json(await submitClaim((await parseBody(c.req.raw, claimSubmitSchema)).signed)),
  );
  // Origin-chain refunds (shared/src/contracts/refund.ts): the address typed and the refund key's address are screened, and the signed transfer's recipient again.
  app.get("/refund/balance", geoBlock, limit("refund-balance", 60), async (c) => c.json(await refundBalance(parseQuery(c.req.raw, refundBalanceQuerySchema))));
  app.post("/refund/prepare", geoBlock, limit("refund-prepare", 30), listReady, async (c) => {
    const request = await parseBody(c.req.raw, refundPrepareRequestSchema);
    screen([request.from, request.to], "transact");
    return c.json(await prepareRefund(request));
  });
  app.post("/refund/send", geoBlock, limit("refund-send", 20), listReady, async (c) => {
    const request = await parseBody(c.req.raw, refundSendSchema);
    screen([request.from, request.to], "transact");
    return c.json(await sendRefund(request));
  });
  app.get("/jupiter/status", geoBlock, limit("wallet-status", 120), async (c) => {
    const { sig, until } = parseQuery(c.req.raw, walletSwapStatusQuerySchema);
    return c.json(await walletSwapStatus(sig, until));
  });

  const fail = (c: Context, error: unknown) => {
    const { status, body } = failureOf(error);
    return c.json(body, status);
  };
  app.notFound((c) => fail(c, new ApiFailure("not_found", "There's nothing here.")));
  app.onError((error, c) => fail(c, error));

  return app;
}
