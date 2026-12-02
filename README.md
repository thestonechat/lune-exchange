# Lune Exchange

Swap crypto across 35 chains from any wallet, with no account or KYC. Lune never holds your funds or keys.

Lune Exchange is an open-source interface to other people's swap and bridge networks. Every quote asks each route that can make the swap at once, picks the one that delivers the most, and shows the all-in cost before you swap. Lune adds a 0.05% fee and no spread.

- **Live site:** https://lune.exchange · [Terms](web/src/pages/terms.astro) · [Privacy](web/src/pages/privacy.astro)
- **Licence:** [AGPL-3.0-only](LICENSE) (the Lune name and logo aren't included: see [TRADEMARKS.md](TRADEMARKS.md))
- **Security reports:** [SECURITY.md](SECURITY.md)

## How it works

```
 browser (web/)                          server (api/)                       routes
 ┌─────────────────────────────┐         ┌──────────────────────────┐       ┌──────────────────────────┐
 │ Astro static page           │  /api   │ Hono on Bun, stateless   │ HTTPS │ NEAR Intents 1Click      │
 │ + one React island (swap)   ├────────►│ quotes · orders · status ├──────►│ Relay · Jupiter          │
 │ wallet signs, refund keys   │         │ tx checks · OFAC screen  │       │ KyberSwap · Mayan        │
 │ recent swaps (localStorage) │         │ geo-block · rate limits  │       │ Solana / NEAR / EVM RPCs │
 └──────────────┬──────────────┘         └──────────────────────────┘       └──────────────────────────┘
                │ deposit to the route's address, or a transaction your own wallet signs
                ▼
          the blockchains
```

The server holds API keys and does the provider work: it asks for quotes, creates orders, builds and checks wallet transactions, follows status and screens addresses. It has no database: it stores no orders, accounts or users.

### The routes

- **NEAR Intents (1Click)** for cross-chain swaps across 35 chains (Bitcoin, Ethereum and its L2s, Solana, Tron, TON, XRP, Sui and more). You send to a one-time deposit address that only NEAR Intents' settlement can spend, and the tokens arrive at your own address on the other chain.
- **Relay** for cross-chain swaps between EVM chains, Solana and Bitcoin, two ways:
  - With a connected wallet on the chain you send from, your wallet signs a deposit to Relay's contract (an exact-amount approval first for a token). A refund goes back to that wallet. Relay routes that would swap through its router first (and same-chain swaps) aren't offered: the router's calls can't be checked.
  - Without one, when you send a chain's own coin (ETH, SOL, BNB…), you send it to a one-time Relay deposit address. Tokens sent without a wallet go through NEAR Intents instead, and Relay's "refund to sender" is never used: a sender can be an exchange.
- **Jupiter** for Solana-to-Solana swaps. Your wallet signs one transaction, and the funds never pass through Lune.
- **KyberSwap** for swaps on one EVM chain. Your wallet signs one transaction (after an exact-amount approval for a token).
- **Mayan** between EVM chains and Solana. Your wallet signs; if the swap can't complete, Mayan refunds that wallet.

Lune's fee (`FEE_BPS`, 0.05% by default) is collected through each route's own integrator-fee mechanism, never by holding funds. The routes charge their own fees on top (NEAR Intents takes at least 0.20%, except between stablecoins), and every quote shows the all-in cost.

### How a route is picked

- Every route that can make the swap is asked at once, each for at most 2.5 seconds; a slower one is left out of that answer. A route that fails 3 times within 5 minutes is skipped for 2 minutes (a refusal, such as an amount too large, isn't a failure).
- Relay is asked only where it can win (stablecoins or one coin between chains, USDT on Tron, deposits of a chain's own coin; see `WORTH_ASKING` in `api/src/providers/relay-quote.ts`). While you browse it gives a price (`/price`, shared for 20 seconds by pair and amounts of about the same dollar value); its firm quote is asked for when you press Swap. Relay calls stay under our key's limits (per minute: quotes 45, prices 90, status 180): over them Relay is left out of that answer and the server logs it once a minute.
- Routes your wallet signs count only when a wallet that holds what you send is connected. When one of them would pay more, the form says so.
- The pick is the route that delivers the most. A route whose amount is an estimate (Mayan's auction) gives up 0.10% in that comparison. A much faster route wins when it delivers within 0.05% of the most and the other takes at least twice as long and a minute more. Times include the sending chain's confirmation.
- Equal amounts go to the route whose refunds are easiest: NEAR Intents, then Relay, Jupiter, KyberSwap, Mayan.
- The pick is made for you: the form shows its quote, and says so when a wallet swap would pay more. Providers and routes stay out of the consumer UI (the legal pages name them).

### Refunds, with nothing to type

If a swap can't complete, the route refunds it. Nobody types a refund address up front:

- With a wallet connected on the chain you sent from, the refund goes straight back to it.
- Without one, your browser makes a key for that one order. The route refunds to that key's account (a NEAR Intents account, or an address on the chain you sent from for Relay). The secret stays in the order's link, after `#` (which browsers never send to a server), and in your browser's storage. If a refund happens, the order's page asks where to send it, as the same token or another, and your browser signs that transfer itself. See `web/src/lib/refund-key.ts`, `web/src/lib/origin-refund-key.ts` and `shared/src/contracts/claim.ts`.

The server never sees a refund key, so nobody can recover one: if you lose the order link and clear your browser, a refund sent to that key can't be claimed.

## Swap pages

Every pair has its own URL: `/swap/{from}-to-{to}`, each side a token symbol or `{symbol}-{chain}` (`/swap/eth-to-sol`, `/swap/btc-to-usdc-sol`, `/swap/usdc-sol-to-usdc-eth`). The rules live in `shared/src/swap-slugs.ts`:

- Lowercase letters and digits. A symbol drops anything else (`$WIF` is `wif`). Chains go by short, stable slugs (`CHAIN_SLUGS`: `eth`, `base`, `arb`, `op`, `sol`, `btc`, `tron`, `ton`, `bsc`, `polygon`, `avax`, `sui`, `near`…), and never get renamed.
- A chain's own coin on its own chain is its bare symbol: `eth` is ETH on Ethereum, `sol`, `btc`, `trx`, `bnb`. Every other token always names its chain (`usdc-sol`, `eth-base`), so a link keeps its meaning when a token is listed on one more chain.
- A bare symbol that isn't a chain's coin goes to its default chain (`DEFAULT_CHAINS`: USDC, USDT, DAI, WETH and WBTC go to Ethereum, and USDT0 to Arbitrum).
- Any other spelling answers **301** with the canonical path: uppercase, a chain's full name or another alias (`ethereum`, `solana`, `matic`, `trc20`), `eth-eth`, a bare `usdc` or a trailing slash.

How the pages are served:

- **Curated pairs** (`web/src/components/pair/pairs.ts`, about 65 of them) are built at deploy by `web/src/pages/swap/[pair].astro`. Each one is indexed, listed in `sitemap.xml` and has its own copy. The copy comes from the pair's own line plus per-token and per-chain facts (`assets.ts`), put together in `copy.ts`. `pairs.test.ts` checks every curated pair against a recorded `/tokens` list. To check it against the live list instead, run `LIVE_API=http://localhost:3201 bun test src/components/pair` in `web/`.
- **Every other pair** is served by one static page, `web/src/pages/swap/index.astro`, and is `noindex`. An inline script names the pair in the h1 and title before the first paint, and the swap island sets the form to it once the token list loads. When the list has no such pair, the page shows its not-found state with links to popular pairs. A bare symbol with no default chain (`/swap/wif-to-sol`) is placed by the list, and the address bar is updated to the canonical path (`/swap/wif-sol-to-sol`).
- **On Vercel** (project root `web/`, installed from the workspace root): Routing Middleware (`web/middleware.ts`, on `/swap/*` only) sends the 301s, and `web/vercel.json` rewrites any `/swap/{pair}` that has no file to `swap/index.html`. Static files take precedence over rewrites, so curated pages are served as they are. `bun run dev` does the same through a small Vite plugin in `astro.config.ts`. `astro preview` drops Vite plugins, so under it only curated pages resolve.
- The swap form keeps whatever the user picks. The URL stays on the page's pair, because the page's words are about that pair.
- Canonical links, `og:url`, `sitemap.xml` and `robots.txt` use https://lune.exchange; a fork sets `SITE_URL` at build time.

## Security model

- **Non-custodial.** Lune never holds funds or keys. Deposit addresses belong to NEAR Intents and Relay, wallet routes are signed by your wallet, and refund keys never leave your browser.
- **No accounts, no orders stored.** An order is identified by its provider and its deposit address, a wallet swap by its transaction. A Relay order link also carries the order itself, signed by the server (`ORDER_SECRET`, `api/src/providers/order-token.ts`) so it can't be edited to show another deposit address. Your recent swaps are kept only in your browser.
- **Wallet transactions are checked before your wallet sees them.** For Relay, KyberSwap and Mayan, the server decodes what the route built and checks the chain, your address as sender, the route's own contract, the token that comes out and who receives it; a route whose transaction can't be fully decoded is dropped, even if it would win. Jupiter's transactions are passed on as Jupiter builds them (after its own simulation), and only deliver to the wallet that signs.
- **Refund claims are checked in the browser.** Before signing a claim, the browser checks the transfer the server relays (asset, amount, recipient, deadline), so a compromised server can't redirect it.
- **Secrets stay on the server.** API keys and the order secret live in `.env` and never reach the browser. Request logs are one line per request: method, path, status and time, without bodies, queries, IPs or addresses.
- **Compliance.** The operator is a US limited liability company (Wyoming), so US sanctions law applies. Every receive, refund and connected-wallet address is checked against the digital currency addresses on OFAC's SDN list (refreshed daily; `api/src/sanctions.ts`), and a match is refused. An optional geo-block refuses requests from embargoed regions, using the country and region headers your edge sets (`GEO_BLOCK`, `api/src/geo.ts`). Routes may also refund deposits they flag.

## Layout

A Bun workspace with three packages:

| Package | What it is |
|---|---|
| `shared/` | Contracts (zod schemas and their types) and per-chain address rules, shared by both apps. The web app imports the schemas as types only. |
| `api/` | The API: Hono on Bun, port 3201. It holds the API keys and all provider, quote, status and screening logic. |
| `web/` | The website: Astro static output with one React island for the swap widget, port 3200. The Terms and Privacy pages are plain static pages (`web/src/pages/`). |

## Develop

You need [Bun](https://bun.sh) 1.3 or later. Node isn't required: the web scripts run Astro on Bun (`bun --bun astro`).

```sh
bun install
cp .env.example .env     # then fill in at least ONECLICK_API_KEY (see below)
bun run dev              # API on :3201, web on :3200 (the web dev server forwards /api/* to the API, stripping /api)
```

### Configuration

All server configuration lives in `.env`. **[`.env.example`](.env.example) documents every value**; the important ones:

| Variable | Needed? | What it does |
|---|---|---|
| `ONECLICK_API_KEY` | Strongly recommended | NEAR Intents partner key. Without it, 1Click adds 0.25% to every swap. |
| `FEE_BPS` | Optional (5) | Lune's fee in basis points. 0 turns it off. |
| `FEE_WALLET` | For fees | Solana wallet the fee is paid to on 1Click, Jupiter and Mayan-from-Solana swaps. Unset: no fee. |
| `EVM_FEE_WALLET` | For fees | EVM wallet the fee is paid to on Relay, KyberSwap and Mayan-from-EVM swaps. Unset: no fee on those. |
| `ORDER_SECRET` | For Relay deposits | Signs Relay order links (32+ random characters, keep it stable). Unset: Relay deposit routes are off. |
| `RELAY_API_KEY`, `JUPITER_API_KEY`, `KYBER_API_KEY`, `MAYAN_API_KEY` | Optional | Higher rate limits. Relay's keyless endpoints are throttled from Jan 9 2027 and retired on Feb 23 2027. |
| `SOLANA_RPC_URL`, `NEAR_RPC_URL` | Optional | RPCs (public ones by default; use a private Solana RPC in production). |
| `SANCTIONS_URL`, `SANCTIONS_EXTRA` | Optional | Where the OFAC list comes from, and extra addresses to refuse. |
| `GEO_BLOCK`, `GEO_COUNTRY_HEADER`, `GEO_REGION_HEADER` | Optional | Regions to refuse, and the edge headers to read them from. |
| `PORT`, `CORS_ORIGINS`, `CLIENT_IP_HEADER` | Deployment | Where the API listens, which sites may call it, and the header holding the client's IP. |
| `PUBLIC_API_URL` | Optional (web) | The API's public URL. Empty: same-origin `/api`. |
| `SITE_URL` | No (web build) | The site's public origin, used for canonical links, `og:url`, the sitemap and `robots.txt`. Default `https://lune.exchange`; forks set their own. |

How each route pays the fee:

- **1Click:** the fee accrues as a NEAR Intents balance of `FEE_WALLET`'s own Intents account (its public key in hex). Only the wallet can move it: withdraw at [near-intents.org](https://near-intents.org) by connecting it and signing.
- **Jupiter:** paid on chain into `FEE_WALLET`'s token accounts (the output token's, else the input's). A pair only carries the fee where such an account exists, so open the ones you want fees in (at least USDC, USDT and wSOL).
- **Mayan from Solana:** paid per swap into `FEE_WALLET`'s token account for the input token (open the ones you want, or that fee is lost). **From an EVM chain:** Mayan collects it and pays `EVM_FEE_WALLET` (weekly, from about 10 USDC).
- **Relay:** accrues in Relay's ledger (in USDC) for `EVM_FEE_WALLET`. Claim it whenever you like by signing with that wallet ([Relay app fees](https://docs.relay.link/references/api/claim-app-fees)).
- **KyberSwap:** paid inside each swap transaction, in the token received, straight to `EVM_FEE_WALLET`.

### Test and check

Run from the root (CI runs the same on every push and pull request, see `.github/workflows/ci.yml`):

```sh
bun run typecheck
bun run lint        # Biome (bun run format to fix)
bun run test        # unit tests in every package (bun:test, next to the code)
bun run build       # static site in web/dist
```

Provider tests run against recorded answers in `api/src/providers/fixtures/`; nothing in the test suite calls a live service.

## Self-hosting

The web app is a static site (`web/dist`); the API runs anywhere Bun does (`cd api && bun run start`, which loads the root `.env`). Serve the API under `/api` on the site's origin, or set `PUBLIC_API_URL` and list the site in `CORS_ORIGINS`. Behind a proxy, set `CLIENT_IP_HEADER` (rate limits) and, for the geo-block, make sure the edge sets country headers.

On Vercel, the site and the API are two projects with root directories `web/` and `api/`. `api/vercel.json` bundles the API into one file (`bun run build`, only `hono` left external for Vercel's Hono preset) and runs it on the Bun runtime. Set `CLIENT_IP_HEADER=x-real-ip`; the geo-block reads Vercel's country headers by default.

If you run a modified copy for others, the AGPL asks you to offer them its source: keep the GitHub link in the footer pointing at your fork. Use your own name and logo, and your own terms and privacy policy: the ones here describe the operator's own service.

## Licence and third-party material

- **Code:** [GNU Affero General Public License v3.0 only](LICENSE). Contributions are accepted under the same licence ([CONTRIBUTING.md](CONTRIBUTING.md)).
- **Lune name and logo:** not licensed for reuse ([TRADEMARKS.md](TRADEMARKS.md)).
- **Wallet, chain, token and provider logos** belong to their owners and are used only to name them. Wallet icons are listed with their sources in [`web/public/wallets/README.md`](web/public/wallets/README.md).
- **Fonts:** Geist and Geist Mono (Vercel) and Instrument Serif (Instrument) are self-hosted from their `@fontsource` packages under the SIL Open Font License 1.1.
- **Dependencies:** all under licences compatible with the AGPL (MIT, ISC, BSD, Apache-2.0 and similar).
