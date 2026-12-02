# Contributing

Thanks for helping. A few things keep this easy for everyone:

- **Talk first about big changes.** Open an issue before a new route, chain or feature, so we can agree on the approach before you write it.
- **Security issues go to [SECURITY.md](SECURITY.md)**, never to a public issue.
- **Set up** as in the [README](README.md#develop): `bun install`, copy `.env.example` to `.env`.
- **Before you open a pull request**, run from the root:

  ```sh
  bun run typecheck && bun run lint && bun run test && bun run build
  ```

  CI runs the same. Format with `bun run format` (Biome).
- **Tests sit next to the code** (`*.test.ts`, `bun:test`). A route or money-path change needs a test, and recorded provider answers go in `api/src/providers/fixtures/` with placeholder addresses only.
- **Keep it small.** One change per pull request, in the style of the code around it. The site is deliberately light: think twice before adding a dependency to `web/`.
- **Never put a secret, key or personal data** in code, tests or fixtures.

By contributing, you agree that your contribution is licensed under the project's licence, [AGPL-3.0-only](LICENSE).
