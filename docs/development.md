# Development guide

The [README](../README.md#development) has the short version: install, `pnpm dev`, the scripts and
the rules. This page has the details: the local PostgreSQL, the test databases, where to find
things in the code, and the route catalogue.

## The local PostgreSQL

`pnpm dev` needs no PostgreSQL install. On its first start it downloads PostgreSQL 17 through the
`embedded-postgres` package (about 300 MB) and creates `.data/postgres`, listening on loopback
port **5437** (`RR_DEV_POSTGRES_PORT` changes it, for `pnpm dev` and the other `dev:*`,
`import:*`, `db:*` and `search:reindex` root scripts). It keeps its generated database password in
that folder and reuses only an authenticated server whose data folder matches. It then runs the
migrations and starts the API (`:3000`), the worker and the web app on **http://localhost:5173**.
Ctrl+C stops it all. The first start takes a minute or two.

- `.env` is optional locally (copy `.env.example`). Leave `DATABASE_URL` out, or `pnpm dev` uses
  that database instead of its own.
- `.data/` is git-ignored. Besides the database it holds the local secret (`secrets-key`; a
  `session-secret` left by older versions is no longer read), uploaded files, the importer cache and the search model cache. To start over,
  back it up and remove `.data/postgres`.
- A killed run can leave a Node process holding port 3000 or 5173; end it before starting again.
- The downloaded binaries have `unaccent` and `pg_trgm` but not `vector`, so a local install
  searches by text only. Point `DATABASE_URL` at a PostgreSQL 17+ server with pgvector to work on
  meaning search ([history-search.md](history-search.md)).

The root `dev:*`, `import:*` and `db:*` scripts work on the `pnpm dev` database; their
`pnpm --filter @rr/api …` and `pnpm --filter @rr/db …` versions use whatever `DATABASE_URL` says.

## Tests

`pnpm test` runs the unit and integration tests (Vitest). They start their own throwaway
PostgreSQL 17 through `embedded-postgres` (root `vitest.config.ts` globalSetup) and give each test
file a fresh clone of a migrated template database (`createTestDb()` from `@rr/db/testing`).
They never touch the development database: do not point test commands at one.

- To run the same tests on another PostgreSQL release (installations may run any from 17 on),
  set `RR_TEST_POSTGRES_BIN_DIR` to a folder holding that release's `initdb`, `postgres` and
  `pg_ctl`, for example the `native/bin` folder of an `@embedded-postgres/*` package for 18.
- The backup round trip (`apps/api/src/backups/round-trip.test.ts`) dumps and restores a test
  database, so it also needs `pg_dump` and `pg_restore` of the server's major release. It looks in
  `RR_TEST_PG_CLIENT_BIN_DIR`, then `RR_TEST_POSTGRES_BIN_DIR`, and is skipped, saying why, when
  neither folder has them (the bundled test PostgreSQL has no client tools).
- CI on Linux does the same with PostgreSQL 17 from the PostgreSQL apt repository
  (`/usr/lib/postgresql/17/bin`): the bundled Linux binaries need ICU 60, which current Ubuntu
  images lack.
- `pnpm test:load` runs the load tests (`*.load.*.test.ts`) alone. Run it after `pnpm test`, not
  at the same time: they measure timings.
- `pnpm --filter @rr/web e2e` (or `pnpm e2e` inside `apps/web`) runs the Playwright browser tests.
  They start their own throwaway PostgreSQL, API and Vite on port 5174 (`RR_E2E_WEB_PORT` changes
  it), and on the next port a second installation with one company only, for the custom reports
  (a server with more than one company runs none). Their browser reaches no host outside this
  machine, so pages load on the fallback font instead of waiting on Google Fonts. On Windows they
  use the installed Edge; elsewhere Playwright's Chromium
  (`pnpm --filter @rr/web exec playwright install chromium`), or set `RR_E2E_BROWSER_CHANNEL` to
  an installed browser such as `chrome`.
- `pnpm smoke` runs the whole system end to end in separate processes, on a throwaway PostgreSQL.
- Web unit tests reject any HTTP request that is not mocked, including to localhost, so an
  incomplete fixture cannot reach a running installation.
- PGlite is used only for the pgvector tests; its single connection cannot prove anything about
  concurrency, which the native PostgreSQL tests cover.
- Temporary folders go through `packages/db/src/temp-dirs.ts` (`makeTempDir`, `removeTempDir`,
  `withTempDir`; `useTempDir` or `tempDirForThisTest` in tests), never `mkdtemp` by hand. They
  are named `rr-<purpose>-p<pid>-…`, so every test run sweeps those of crashed runs.

Benchmark tests log their measurements but never rewrite their committed reports unless asked:
set `RR_WRITE_REPORTS=true` to save a fresh report (the database-port benchmark also needs
`RR_BENCHMARK_ENGINE=postgresql`).

## Where things are

| Looking for                          | Start at                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Commands and events                  | `apps/api/src/commands/bus.ts` (`executeCommand`), one file per area beside it                                |
| Who may do what                      | `packages/shared/src/permissions.ts`, `apps/api/src/commands/permissions.ts`                                  |
| Who may see what (404, not 403)      | `packages/db/src/visibility.ts`, the only place                                                               |
| Routes and request schemas           | `apps/api/src/routes/`, `packages/shared/src/schemas/`                                                        |
| Time tracking                        | `apps/api/src/commands/timers.ts`, `apps/web/src/time/`                                                       |
| Live updates                         | `apps/api/src/realtime/`, `apps/web/src/live/eventKeys.ts`                                                    |
| Worker handlers                      | `apps/worker/src/handlers.ts`                                                                                 |
| Webhook deliveries                   | `apps/worker/src/webhooks.ts`                                                                                 |
| Lag log                              | `apps/api/src/performance/`, `apps/web/src/performance/slowLoads.ts`                                          |
| Search and history answers           | `apps/api/src/search/`, `apps/api/src/routes/ask.ts`                                                          |
| Questions: the line, the program     | `apps/api/src/questions/` (`pnpm --filter @rr/api start:questions`; unset `RR_QUESTIONS_URL` in development)  |
| MCP tools                            | `apps/mcp/`                                                                                                   |
| Importer                             | `apps/api/src/importer/` (synthetic Runrun.it answers in `fixtures/`)                                         |
| Schema and migrations                | `packages/db/src/schema/`, `packages/db/migrations/` (fresh installs start at `0000_baseline.sql`)            |
| Report views                         | the `report_*` views in `packages/db/migrations/`; documented in `docs/database.md`                           |
| Screens                              | `apps/web/src/routes/`, `components/`, one folder per area (`task/`, `eu/`, …)                                |
| UI text, theme                       | `apps/web/src/i18n/pt-BR.json`, `apps/web/src/styles/tokens.css`                                              |
| Colour picker and highlight contrast | `apps/web/src/components/ColorPicker.tsx` (react-colorful, MIT), `apps/web/src/richText/AdaptiveHighlight.ts` |
| Test database                        | `createTestDb()` from `@rr/db/testing`                                                                        |
| API route catalogue and sweep        | `apps/api/src/test/api-sweep/` (one row per route), run by `routes/api-sweep.test.ts`                         |

## Adding an API route

A new API route needs a row in the route catalogue (`apps/api/src/test/api-sweep/catalogue-*.ts`):
its request, the test files that cover it, and what each kind of caller gets (the permission
matrix). `routes/route-coverage.test.ts` fails until it has one. To fill the row's outcomes, run
the sweep with `API_SWEEP_RECORD=<file>` and check the recorded statuses by hand. Every route also
appears in the API wiki and the OpenAPI document; `/api/v1.0` stays reserved for the
Runrun.it-compatible layer.

## Changing the schema

Change `packages/db/src/schema/`, then write the next migration
(`pnpm --filter @rr/db drizzle-kit generate` drafts it) and apply it with
`pnpm --filter @rr/db migrate`. Anything people would report on also updates the matching
`report_*` view in the same migration and its entry in [database.md](database.md).

## Migrations

A new database runs `packages/db/migrations/0000_baseline.sql`, then every migration after it.
The baseline creates each table with its final columns, types, collations, indexes, constraints
and privileges, and the functions and `report_*` views; nothing in it creates a table one way and
alters it later.

### The retired chain

Until 2026-12-04 the schema grew through `0001_baseline` … `0017_custom_reports` (there is no
`0014`), and later files altered tables that earlier ones had just created (`events.automation_id`,
the ids' collation, columns added to the automation and planning tables). They were squashed into
the baseline and kept unchanged, with their journal, in `packages/db/migrations-retired-chain/`.
`baseline-equals-retired-chain.regression.test.ts` builds one database each way and compares a
description of both schemas (`schema-description.ts`: columns in order, types, defaults,
collations, constraints, indexes, enums, views, functions, comments, owners and grants).

Databases created before the squash keep working:

- **One that finished the chain**, like the development database (`pnpm dev` had migrated it to
  `0017`), recorded `0017`'s journal time last. The baseline carries that same time, and Drizzle's
  migrator applies only migrations dated later than the last one a database has, so it skips the
  baseline; later migrations reach it as they reach new databases. Its `__drizzle_migrations`
  keeps the chain's sixteen rows, where a new database has one row for the baseline.
- **One stopped partway** (at `0010_planned_targets`, say) is finished first: `runMigrations` sees
  a last migration older than the chain's end and applies the rest of the retired chain
  (`retired-chain.ts`), then skips the baseline as above. Nothing is applied twice, because
  Drizzle skips the retired migrations the database already has, and nothing is lost. The files
  stay for this instead of refusing such a database: the regression test needs them anyway.
- One difference remains, read by nothing. Views of a database that ran the chain
  print a few `IN` lists another way (`= ANY (ARRAY[('a'::varchar)::text, …])` rather than
  `= ANY ((ARRAY['a'::varchar, …])::text[])`), because `0012_ids_collate_c` rebuilt every view from
  PostgreSQL's printed copy; they mean the same and print the same once read back again.
- With pgvector installed, `task_search_chunks.embedding` is the last column, as the baseline adds
  it (production was built from the baseline). A database that ran the chain with pgvector had it
  before `comment_id`; `0024_task_search_embedding_position` makes `rr_enable_task_vectors()` move
  it to the end there, keeping every vector, and change nothing where it is already last
  (`task-vector-columns.regression.test.ts`, which needs a test server with pgvector).

Never edit the retired chain or the baseline: an installed database never runs a migration twice,
so an edit reaches new databases only.

### Adding a migration

Write it after the baseline, with a journal time later than the last entry
(`migration-journal-order.regression.test.ts`). Until a release ships it, a table, enum or view a
migration created is changed by editing that migration, not by another file
(`migration-patches.regression.test.ts`; the release line is `LAST_RELEASED_MIGRATION` there,
today `0022_recent_tasks`, and moves to a release's last migration when the release
ships). A database
never runs a migration twice, so one that already applied the migration you edit would miss the
change: `runMigrations` refuses it instead, naming the migration (`edited-migrations.ts`). Rebuild
your development database (it holds test data; back up and remove `.data/postgres`), or apply the
change to it by hand and update its row in `__drizzle_migrations` to the file's new hash. Line
endings are not edits (git checks the files out with CRLF on Windows). The retired chain's rows are
not checked, nor the baseline on a database that ran the retired chain.
