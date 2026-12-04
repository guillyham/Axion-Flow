# Contributing to Axion Flow

Contributions are accepted under the [MIT license](LICENSE). By submitting a contribution,
you confirm you can license it under those terms. Follow our [Code of Conduct](CODE_OF_CONDUCT.md).

Use Node 24 and the pinned pnpm version (`corepack enable`, then `pnpm install --frozen-lockfile`).
`pnpm dev` starts an isolated local PostgreSQL, API, worker and browser app. Use synthetic data; never
include company exports, real credentials or personal information in issues or test fixtures.
See [README](README.md) for first-admin setup and self-hosting.

Create a topic branch from the repository's current default branch and open a pull request.
Avoid unrelated formatting changes. Explain the user-visible problem and resulting behavior,
and include the checks you ran. Maintainers handle merging; do not rewrite shared history.

- Write the failing test first. Every bug fix needs a regression test.
- Run changed-area tests, `pnpm typecheck` and `pnpm lint` before submitting.
- Tests use throwaway databases; never point tests at a live installation. Run `pnpm test:load`
  alone after other tests finish. The importer tests use fixtures and never contact Runrun.it.
- Format with Prettier. UI text belongs in i18next, starting with `pt-BR`; the current UI is Portuguese.
- Domain writes belong in `executeCommand`, with permanent events in the same transaction.
  Keep visibility in `packages/db/src/visibility.ts`, returning 404 for invisible entities.
- Document schema changes in readable report views and `docs/database.md`, and update setup docs
  when a command, environment variable or deployment requirement changes.
- New dependencies need a license and maintenance check. Ask before adding dependencies outside
  the project's approved license list; do not silently relicense an upstream package.

Private vulnerabilities go through [SECURITY.md](SECURITY.md), not public issues.
