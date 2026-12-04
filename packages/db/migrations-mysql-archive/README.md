# Retired MySQL migrations and tests

This directory preserves the MySQL history through the Step 3 bot/webhook migration.
`0000`–`0054` are main's migrations exactly as they ran on MySQL (personal automations, sprint
capacity, report metadata refresh, sprint participants). The bot/webhook migration was written
on a branch cut before those and never ran on any database; it is kept as `0055` so the numbers
stay unique. Its snapshot does not include the `0051`–`0054` tables.
Nothing here is executed, imported or compiled by the PostgreSQL application or test suite.
New databases use only `../migrations/0000_baseline.sql`.

`testing/` preserves engine-specific incremental-migration, MySQL bootstrap and old server tests.
Their old imports/fixtures describe the retired MySQL engine, so they are historical references,
not runnable PostgreSQL tests. Functional schema, reports, visibility, importer and API tests
remain active and were ported. PostgreSQL baseline idempotence, UTF8/ICU constraints, native
lifecycle/persistence, real concurrent locking, template clones, report-role permissions and
SQL/shared timer property parity replace the retired engine tests. See the Step 6 report for
an explicit inventory and results. Never run this archive against a PostgreSQL database.
