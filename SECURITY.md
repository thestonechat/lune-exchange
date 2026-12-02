# Security policy

Lune Exchange moves real money, so we take reports seriously and answer them quickly.

## Reporting a vulnerability

Report it privately through GitHub: [Report a vulnerability](https://github.com/thestonechat/lune-exchange/security/advisories/new) (the repository's Security tab). Include:

- what you found and where (file, endpoint or page),
- how to reproduce it, ideally with a proof of concept,
- what an attacker could do with it.

Please don't open a public issue or pull request for a vulnerability, and don't share it with anyone else until we've fixed it or agreed a disclosure date with you.

We aim to acknowledge a report within 3 business days and to tell you within 10 business days what we'll do about it. We're happy to credit you when the fix ships, unless you'd rather stay anonymous.

## Scope

In scope:

- This repository: the API (`api/`), the website (`web/`) and the shared contracts (`shared/`).
- The production deployment at `lune.exchange` and its API.

Especially interesting:

- Anything that could send a user's funds, fee or refund somewhere other than where the user meant: a quote, deposit address, transaction or order link that can be altered, forged or swapped.
- Wallet transactions the server builds that pass its checks but do something else.
- Ways to read or steal a refund key (the `#rk=` part of an order link, or the browser's storage of it).
- Bypassing the sanctions screening or the geo-block.
- Injection, request forgery or secret disclosure on the API.

Out of scope:

- The routes' own systems (NEAR Intents, Relay, Jupiter, KyberSwap, Mayan), wallets and blockchains: report those to their owners. A bug in how Lune *uses* them is in scope.
- Denial of service by sheer volume, and rate limits on endpoints that hold nothing.
- Missing security headers or best practices with no demonstrated impact.
- Social engineering, physical attacks, and attacks that need a compromised device or browser extension.
- Reports produced only by automated scanners.

## Safe harbour

We won't pursue legal action or ask anyone to, against research that:

- is done in good faith, to find and report vulnerabilities;
- avoids harming users, their funds and their privacy: test with your own wallets and small amounts, and never touch other people's orders or funds;
- doesn't degrade the service for others, and stops as soon as you've shown the problem;
- follows this policy, including keeping the issue private until it's fixed.

If a third party takes action against you over research that followed this policy, we'll make it known that you acted with our authorisation. This safe harbour covers the operator's own systems only: it can't authorise testing of the routes' or anyone else's systems.

We don't run a paid bug bounty at the moment.
