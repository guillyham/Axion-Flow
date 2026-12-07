# PostgreSQL deployment

PostgreSQL 17 or newer is the only server; the app refuses anything older at startup (`packages/db/src/server-check.ts`). Use UTF8, ICU and server packages providing `vector`,
`unaccent` and `pg_trgm`. An external server is the default; the optional Compose profile
`with-postgres` (`with-mysql` is a compatibility alias) runs `pgvector/pgvector:pg17` without
publishing a database port. The development-only trial uses an owner account; production uses
the separate roles below. Docker builds and deployment remain unverified on this workstation.

For production with PostgreSQL in Compose too, `docker-compose.bundled-postgres.yml` creates
these roles and grants by itself (`deploy/postgres/`), never publishes the database port and
replaces the TLS setup below with the Compose network and an SSH tunnel
([self-hosting.md](self-hosting.md#the-bundled-postgresql)).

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
-- events is permanent history: the app only adds rows and sets dispatched_at.
REVOKE UPDATE, DELETE ON events FROM rr;
GRANT UPDATE (dispatched_at) ON events TO rr;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rr;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO rr;
ALTER DEFAULT PRIVILEGES FOR ROLE rr_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rr;
ALTER DEFAULT PRIVILEGES FOR ROLE rr_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO rr;
```

The runtime role gets no CREATE, role management, database ownership or superuser rights. On
`events` it may only add rows and set `dispatched_at` (the worker's outbox). The database holds
that too: since migration `0002_events_permanent`, triggers refuse deleting or emptying `events`
and changing any other column, whichever role asks. An installation that granted the broad
version of these lines before can run the `REVOKE`/`GRANT ... (dispatched_at)` pair now. The
default privileges cover tables later migrations create; a later migration that needs a narrower
grant says so in its release notes.
The spreadsheet role is separate: `pnpm report-reader` grants only SELECT on named report views,
not application tables. It has a read-only transaction default and no schema/temp creation.

```ini
DATABASE_URL=postgresql://rr:encoded-password@db-host:5432/rr?sslmode=verify-full
MIGRATOR_DATABASE_URL=postgresql://rr_migrator:encoded-password@db-host:5432/rr?sslmode=verify-full
```

URL-encode reserved password characters. See [node-postgres SSL](https://node-postgres.com/features/ssl)
and [its URL options](https://github.com/brianc/node-postgres/blob/master/packages/pg-connection-string/README.md).

## Network access and TLS

The usual small installation runs PostgreSQL on the same server as Docker. The containers reach it
at `host.docker.internal`, which Compose maps to the Docker bridge's gateway (`172.17.0.1` unless
Docker was set up otherwise: `ip -4 addr show docker0`), and their connections come from the
Compose network. Spreadsheets connect from the office. Every connection uses TLS and SCRAM
passwords; nothing else may connect.

**A certificate.** The app checks the server's name against its certificate, so the certificate
names `host.docker.internal` (plus the name the office uses, here `db.example.com`). A private
certificate authority (CA) of your own is enough:

```bash
sudo mkdir -p /etc/postgresql/tls && cd /etc/postgresql/tls
sudo openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -subj "/CN=Axion Flow database CA" \
  -keyout ca.key -out ca.crt
sudo openssl req -newkey rsa:3072 -nodes -subj "/CN=host.docker.internal" \
  -keyout server.key -out server.csr
printf 'subjectAltName=DNS:host.docker.internal,DNS:localhost,IP:127.0.0.1,DNS:db.example.com\n' \
  | sudo tee server.ext >/dev/null
sudo openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 825 \
  -extfile server.ext -out server.crt
sudo chown postgres:postgres server.key server.crt && sudo chmod 600 server.key
```

Move `ca.key` off the server (into the password manager with the other secrets): it is needed
only to make the next certificate. `ca.crt` is public; spreadsheet users get a copy.

**`postgresql.conf`:**

```ini
# This machine, the Docker bridge gateway and the address the office reaches; nothing else.
# PostgreSQL starts if one address is missing, but cannot be reached on it: start it after Docker
# (systemctl edit postgresql: [Unit] After=docker.service).
listen_addresses = 'localhost,172.17.0.1,203.0.113.10'
password_encryption = scram-sha-256
ssl = on
ssl_cert_file = '/etc/postgresql/tls/server.crt'
ssl_key_file = '/etc/postgresql/tls/server.key'
ssl_min_protocol_version = 'TLSv1.2'
```

**`pg_hba.conf`** (PostgreSQL uses the first line that matches; replace the distribution's
`host ... all` lines instead of adding below them). Compose chooses its network's subnet when it
first creates it: read it with
`docker network inspect axion-flow_default --format '{{(index .IPAM.Config 0).Subnet}}'` (the
network is named after the folder) and write that exact subnet, here `172.18.0.0/16`:

```text
# TYPE   DATABASE  USER                  ADDRESS            METHOD
local    all       postgres                                 peer
# The administrator over TCP (pnpm report-reader in a container): this machine only.
hostssl  rr        postgres              127.0.0.1/32       scram-sha-256
# The app, the migrator and the custom reports: this machine and the Compose network only.
hostssl  rr        rr,rr_migrator        127.0.0.1/32       scram-sha-256
hostssl  rr        rr,rr_migrator        ::1/128            scram-sha-256
hostssl  rr        rr,rr_migrator        172.18.0.0/16      scram-sha-256
hostssl  rr        rr_report_reader      172.18.0.0/16      scram-sha-256
# Spreadsheets: the office network only.
hostssl  rr        rr_report_reader      198.51.100.0/24    scram-sha-256
```

A connection that matches no line is refused. Never add a line for `0.0.0.0/0` or `::/0`, nor
`trust`/`md5` lines. Reload with `sudo systemctl reload postgresql`, set every role's password
again after switching to `scram-sha-256` (an older MD5 hash cannot log in by SCRAM), and keep 5432
closed at the firewall to everyone but the office.

**The app's URLs.** Give the containers the CA through a `docker-compose.override.yml` next to
`docker-compose.yml` (Compose reads it by itself):

```yaml
services:
  migrate:
    volumes: ['/etc/postgresql/tls/ca.crt:/run/rr-db-ca/ca.crt:ro']
  api:
    volumes: ['/etc/postgresql/tls/ca.crt:/run/rr-db-ca/ca.crt:ro']
  worker:
    volumes: ['/etc/postgresql/tls/ca.crt:/run/rr-db-ca/ca.crt:ro']
```

and point the URLs in `.env` at it:

```ini
DATABASE_URL=postgresql://rr:encoded-password@host.docker.internal:5432/rr?sslmode=verify-full&sslrootcert=/run/rr-db-ca/ca.crt
MIGRATOR_DATABASE_URL=postgresql://rr_migrator:encoded-password@host.docker.internal:5432/rr?sslmode=verify-full&sslrootcert=/run/rr-db-ca/ca.crt
REPORT_READER_DATABASE_URL=postgresql://rr_report_reader:encoded-password@host.docker.internal:5432/rr?sslmode=verify-full&sslrootcert=/run/rr-db-ca/ca.crt
```

`docker compose logs migrate` shows a certificate or name mismatch at once. Test it on the
deployment host, and never turn verification off to make it pass.

## Runtime contracts

Sessions use UTC, millisecond `timestamptz` stores instants, and reports convert through native
`AT TIME ZONE` using `companies.timezone`. Calendar dates and shift clock times remain DATE/TIME.
Commands and events commit together at READ COMMITTED; SQLSTATE 40P01/40001 retry lost races.
Workers use a connection-scoped advisory lock plus SKIP LOCKED row claims on that same connection.
Case/accent-insensitive ICU comparisons apply to names and identifiers; byte-position keys use C.
Text lookups fold to deterministic stored columns because PostgreSQL 17 cannot apply LIKE to a
nondeterministic ICU collation.

## Backups and recovery

Back up the database and `rr-files` together; the model cache can be downloaded again. Every
backup is encrypted before it touches the disk, written outside the app folder (readable by root
only) and copied off the server; [self-hosting.md](self-hosting.md#backups) has the nightly script.
Use `pg_dump --format=custom rr` as the PostgreSQL administrator (`sudo -u postgres` on the same
host) piped into `age` (or `gpg --encrypt`) for a public key whose private half stays off the
server. The encryption secrets (`RR_SECRETS_KEY` in `.env`) and the backup's private key are kept
apart from the backups, in the company's password manager: a backup together with its key, or the
database together with `RR_SECRETS_KEY`, gives away everything they protect.

Restore-test regularly, on another machine: decrypt with the private key, then
`pg_restore --dbname=rr-restored rr.dump` into a scratch PostgreSQL 17-or-newer database with the
required extensions installed. Roles are cluster objects: provision the documented roles
separately or back them up through an administrator-managed globals dump. Then run
`pnpm --filter @rr/db check` with DATABASE_URL pointing only at the scratch database and
RR_FILES_DIR at the restored files. The integrity command only reads. Never use a spreadsheet role
for this check: it cannot read tables. Delete the decrypted copies afterwards.
Database/network/OS updates, storage encryption, audit logging and backup retention remain operator
responsibilities. No production import, Docker run or TLS deployment has been performed here.

## Changing RR_SECRETS_KEY

`RR_SECRETS_KEY` encrypts the secrets the database keeps: the SMTP password, profile and bot API
tokens and webhook signing secrets. Each stored value names the key that wrote it and is bound to
its own row, so a value copied onto another row does not open. To replace the key (for example
when it may have been seen):

1. Generate a new one (`openssl rand -hex 32`). Set it as `RR_SECRETS_KEY` and put the old one in
   `RR_SECRETS_KEY_PREVIOUS`, on the API and the worker, then restart both. Existing secrets keep
   working; everything saved from then on uses the new key.
2. Replace the secrets themselves, since whoever saw the old key may have read them: type the SMTP
   password again in Configurações › E-mail, regenerate the profile and bot API credentials, and
   create the webhooks' signing secrets again (changing a webhook's URL makes a new one).
3. Once every secret was saved again, remove `RR_SECRETS_KEY_PREVIOUS` and restart. A value still
   under the old key then answers as unreadable (`password_unreadable` in the e-mail test).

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
