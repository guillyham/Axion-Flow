# Retired PostgreSQL migration chain

These sixteen migrations (`0001_baseline` … `0017_custom_reports`; there is no `0014`) built the
PostgreSQL schema until 2026-12-04, with later files altering tables earlier ones had created. They
were squashed into `../migrations/0000_baseline.sql`, which builds the same schema with each table
right the first time.

They are kept unchanged, with their journal, for two reasons:

- a database created before the squash and stopped partway through them is finished from here
  before the baseline is considered (`../src/retired-chain.ts`);
- `../src/baseline-equals-retired-chain.regression.test.ts` builds a database from them and one
  from the baseline, and requires identical schemas.

Never edit or add to them. New migrations go in `../migrations/` (see `docs/development.md`,
"Migrations").
