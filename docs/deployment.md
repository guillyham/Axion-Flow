# PostgreSQL deployment

PostgreSQL 17 or newer is the only server; the app refuses anything older at startup (`packages/db/src/server-check.ts`). Use UTF8, ICU and server packages providing `vector`,
`unaccent` and `pg_trgm`. An external server is the default; the optional Compose profile
`with-postgres` (`with-mysql` is a compatibility alias) runs `pgvector/pgvector:pg17` without
publishing a database port. The development-only trial uses an owner account; production uses
the separate roles below. Docker builds and deployment remain unverified on this workstation.

## Initial setup

As the server administrator, create passwords through your secret manager or interactive psql
rather than putting real values in shell history. These are placeholders:

```sql
CREATE ROLE rr_migrator LOGIN PASSWORD 'replace-migrator-password';
CREATE ROLE rr LOGIN PASSWORD 'replace-runtime-password';
CREATE DATABASE rr OWNER rr_migrator ENCODING 'UTF8' TEMPLATE template0;
```

Connect to `rr` as the administrator and install pgvector (server binaries must already exist):

```sql
CREATE EXTENSION IF NOT EXISTS vector;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO rr_migrator;
```

Run migrations as `rr_migrator`, with `MIGRATOR_DATABASE_URL`. The fresh `0000_baseline` installs
trusted `unaccent`/`pg_trgm`, ICU `rr_ci`, every table in its final form, generated text-search
indexes, read-only calculation functions and all 39 report views. MySQL migrations are archived and
never run. A database created before 2026-12-04 finishes the retired PostgreSQL chain it started
on (`packages/db/migrations-retired-chain/`, in both images) and then skips the baseline
([development.md](development.md#migrations)).
Creating extensions/ICU may require administrator help under managed-host restrictions.

After migration, as `rr_migrator` in `rr`:

```sql
GRANT CONNECT ON DATABASE rr TO rr;
GRANT USAGE ON SCHEMA public TO rr;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rr;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rr;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO rr;
ALTER DEFAULT PRIVILEGES FOR ROLE rr_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rr;
ALTER DEFAULT PRIVILEGES FOR ROLE rr_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO rr;
```

The runtime role gets no CREATE, role management, database ownership or superuser rights.
For stricter event history grants, replace broad table grants with per-table grants and grant
only UPDATE(dispatched_at) on events. Keep grants synchronized with future migrations.
The spreadsheet role is separate: `pnpm report-reader` grants only SELECT on named report views,
not application tables. It has a read-only transaction default and no schema/temp creation.

```ini
DATABASE_URL=postgresql://rr:encoded-password@db-host:5432/rr?sslmode=verify-full
MIGRATOR_DATABASE_URL=postgresql://rr_migrator:encoded-password@db-host:5432/rr?sslmode=verify-full
```

URL-encode reserved password characters. Configure the server's `pg_hba.conf` to allow only
expected hosts using SCRAM and TLS (`hostssl`), and provide a trusted CA using the driver's
`sslrootcert` connection option when required. Test certificate verification on the deployment
host; do not disable it. See [node-postgres SSL](https://node-postgres.com/features/ssl) and
[its URL options](https://github.com/brianc/node-postgres/blob/master/packages/pg-connection-string/README.md).

## Runtime contracts

Sessions use UTC, millisecond `timestamptz` stores instants, and reports convert through native
`AT TIME ZONE` using `companies.timezone`. Calendar dates and shift clock times remain DATE/TIME.
Commands and events commit together at READ COMMITTED; SQLSTATE 40P01/40001 retry lost races.
Workers use a connection-scoped advisory lock plus SKIP LOCKED row claims on that same connection.
Case/accent-insensitive ICU comparisons apply to names and identifiers; byte-position keys use C.
Text lookups fold to deterministic stored columns because PostgreSQL 17 cannot apply LIKE to a
nondeterministic ICU collation.

## Backups and recovery

Back up database, `rr-files`, model cache (optional to redownload) and encryption secrets together.
Use `pg_dump --format=custom --file=rr.dump rr`, with credentials supplied securely by the server's
normal credential mechanism. Restore with `pg_restore --dbname=rr-restored rr.dump` into a scratch
PostgreSQL 17-or-newer database with required extensions installed. Roles are cluster objects: provision
the documented roles separately or back them up through an administrator-managed globals dump.

Encrypt backups, keep keys separately, regularly restore-test, then run `pnpm --filter @rr/db check`
with DATABASE_URL pointing only at the scratch database and RR_FILES_DIR at restored files.
The integrity command only reads. Never use a spreadsheet role for this check: it cannot read tables.
Database/network/OS updates, storage encryption, audit logging and backup retention remain operator
responsibilities. No production import, Docker run or TLS deployment has been performed here.

## Enabling local meaning search

1. Install pgvector on PostgreSQL **17 or newer**, then `CREATE EXTENSION vector` as an administrator before
   migration. The baseline creates the real `vector(384)` column and cosine
   HNSW index. If adding vector to an already migrated installation, the table owner runs
   `SELECT rr_enable_task_vectors()` first. A normal subsequent reindex needs only projection DML.
2. Deploy API/worker from the same revision. Their images use Node's Debian/glibc base for the
   native ONNX CPU library. CUDA installation is disabled. These Docker builds are **not verified**
   on this Windows host; build and smoke-test them on the deployment host.
3. Keep a writable `RR_MODELS_DIR` accessible to the runtime user. Compose mounts `rr-models` at
   `/var/lib/rr/models` for both services. Allow HTTPS model asset downloads once, or prepopulate
   the exact pinned model cache from a trusted installation; then set `RR_MODELS_OFFLINE=true`.
   E5 needs about 129 MiB of assets. Model cache may be redownloaded instead of backed up.
4. Import tasks, then `pnpm search:reindex`. In a container, use
   `docker compose exec api node --import tsx src/search/reindex-cli.ts` from `/app/apps/api`.
   Resume the same command after interruption; add `--restart` to rebuild/repair the projection.
   Progress contains counts only. The worker catches up with later task edits automatically.
5. Warm a search after startup before measuring steady-state latency. Cold model load/download
   latency is distinct from search p95. Model errors retain text search and retry indexing.

Queries embed only the user's question locally and select stored vectors/passages. Task text
never goes to a hosted embedding or language-model API. The native Windows local server remains
text-only until an external PG17+vector server is supplied. Benchmarking here uses synthetic
PGlite/pgvector fixtures; verify native production query plans, visibility distribution, memory,
latency and Portuguese relevance on the destination hardware before claiming a service budget.
Stop old workers before replacing a model version and reindex before serving its semantic hits.
