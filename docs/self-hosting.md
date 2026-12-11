# Self-hosting Axion Flow

The full production guide. The [README](../README.md#install-it-on-a-server) has the short
version; this page adds the details, the HTTPS proxy, the spreadsheet user and a checklist for the
first deployment. Database roles, grants, TLS and restore tests are in
[`deployment.md`](deployment.md).

Everything runs from `docker-compose.yml`: four containers (`migrate`, `api`, `worker`, `web`)
and volumes for uploaded files, the local search model and the Runrun.it import's progress
(`rr-runrunit`, so an import resumes after the API is recreated), plus a small log of slow moments
(`rr-lag-log`, [When it feels slow](#when-it-feels-slow)). **External PostgreSQL is the
default**: provide a PostgreSQL server, version 17 or newer (17 and 18 are tested), on the same
machine or elsewhere. The optional `with-postgres` profile is meant for a local trial.
To run PostgreSQL in Compose too, in production, see
[the bundled PostgreSQL](#the-bundled-postgresql).

> The Docker files were written and reviewed on machines without Docker and have not been built
> in production yet. Do the first deployment on a test server and go through the checklist at
> the end of this page.

## Contents

- [Install with one command](#install-with-one-command)
- [1. What you need](#1-what-you-need)
- [2. Prepare PostgreSQL](#2-prepare-postgresql)
- [3. Get the code and write `.env`](#3-get-the-code-and-write-env)
- [4. Start it](#4-start-it)
- [5. HTTPS in front](#5-https-in-front)
- [6. Spreadsheets (optional)](#6-spreadsheets-optional)
- [Sign-in and sessions](#sign-in-and-sessions)
- [Backups](#backups)
- [Updating](#updating)
  - [Updating to the release with permission reach](#updating-to-the-release-with-permission-reach)
  - [Repairs after an update](#repairs-after-an-update)
- [When it feels slow](#when-it-feels-slow)
- [First-deployment checklist](#first-deployment-checklist)
- [The bundled PostgreSQL](#the-bundled-postgresql)
- [The local trial](#the-local-trial)

## Install with one command

On a fresh Linux server with Docker Engine and its compose plugin:

```bash
git clone https://github.com/guillyham/Axion-Flow.git /opt/axion-flow
cd /opt/axion-flow
./install.sh
```

`install.sh` asks nothing. In order, it:

1. **Checks the server**: Docker answers (it never installs Docker itself: it says how, and
   stops), Compose 2.20 or newer, about 4 GB of memory and 10 GB free where Docker keeps its data.
2. **Writes `.env`** next to `docker-compose.yml`, readable by you only, with every secret drawn
   from `/dev/urandom`: the three database passwords and `RR_SECRETS_KEY`
   (`--no-secrets-key` leaves it out: no e-mail, bot or API credentials and webhooks until it is
   added). It never overwrites an existing `.env`.
3. **Starts everything** with the bundled PostgreSQL ([below](#the-bundled-postgresql)) and Caddy
   for HTTPS (`docker-compose.caddy.yml`), then waits until the API is healthy. If something does
   not start, it shows each container's state and which `docker compose logs …` to read; run it
   again after fixing, it carries on.
4. **Creates the company and its first administrator, `admin` / `admin`**
   (`apps/api/src/initial-admin.ts`, only in an empty database). Everyone can guess that, so
   `admin` is the *setup account* (`users.is_setup_account`): it sees **Configurações › Usuários**
   and nothing else, and the API answers it on the people routes only. For as long as it exists
   the top bar shows a **!** ("Usuário admin não foi deletado ainda!") to the people who manage
   users. Sign in as `admin`, create your own user with the **Administrador (P.O.)** profile and a
   password, then delete `admin` with **Excluir** (then **Confirmar exclusão**) on its own page,
   or from your administrator's login. It is the one person ever deleted: everyone else is
   deactivated. The history keeps what it did, and a `user.deleted` event says who it was.
   **Excluir** needs another active Administrador. In the database instead (no history entry),
   as the `rr` role, in one transaction:

   ```sql
   BEGIN;
   DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE is_setup_account);
   DELETE FROM user_work_schedules WHERE user_id IN (SELECT id FROM users WHERE is_setup_account);
   DELETE FROM user_time_off WHERE user_id IN (SELECT id FROM users WHERE is_setup_account);
   DELETE FROM team_members WHERE user_id IN (SELECT id FROM users WHERE is_setup_account);
   UPDATE notifications SET actor_id = NULL
     WHERE actor_id IN (SELECT id FROM users WHERE is_setup_account);
   DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE is_setup_account);
   DELETE FROM users WHERE is_setup_account;
   COMMIT;
   ```
5. Prints **Sistema está pronto para o uso**, the link, the first login, where `.env` is, and the
   commands to upgrade, back up and restore.

**HTTPS.** Production sign-in cookies travel over HTTPS only, so there is always HTTPS:

- Without options, the link is `https://<the server's IP>` (`--address` names it when the
  detected one is wrong). Caddy signs a certificate with an authority of its own, and browsers
  warn once that they do not know it. To stop the warning, install that authority's certificate
  on the company's computers: `docker compose exec caddy cat /data/caddy/pki/authorities/local/root.crt`.
- `--domain tasks.example.com`: a domain that points at the server, with ports 80 and 443 open;
  Caddy gets and renews a Let's Encrypt certificate, and sends `Strict-Transport-Security`.
- `--own-proxy https://tasks.example.com`: no Caddy; your proxy serves that address and forwards
  to `127.0.0.1:8080` as in [section 5](#5-https-in-front).

**Backups.** `--backup-recipient age1…` (the public half of a key made on your own computer,
["The backup key, once"](#backups)) installs `deploy/backup.sh` for root's cron at 02:30
([backups of the bundled PostgreSQL](#backups-of-the-bundled-postgresql)); it needs `age` on the
server (`sudo apt install age`). The private key stays in the password manager, never on the
server. Add it later with `./install.sh upgrade --skip-backup --backup-recipient age1…`.

**Afterwards.**

```bash
./install.sh upgrade   # backup first, then git pull, rebuild and migrate
./install.sh backup    # an encrypted backup now
```

Run again without arguments, it sees `.env` and offers to upgrade instead. `upgrade` refuses to
go on without a backup unless `--skip-backup` says so. Restoring is by hand, on purpose:
[restore](#restore).

## 1. What you need

- A Linux server (Ubuntu 24.04 LTS or similar) with 2 CPUs, 6 GB RAM (4 GB is the least), and disk for the database
  plus attachments (up to 25 MB each).
- Docker Engine with the compose plugin (`docker compose version`), and `git`.
- A domain name pointing at the server, for HTTPS; ports 80 and 443 open.
- PostgreSQL 17 or newer, built with ICU, with the `unaccent` and `pg_trgm` extensions
  available. `pgvector` is optional: without it, search uses indexed text only; with it, search
  also finds tasks by meaning ([history-search.md](history-search.md)).

## 2. Prepare PostgreSQL

The database must use UTF8. Follow [the database setup and grants](deployment.md) to create
`rr_migrator` (schema owner) and `rr` (runtime rows only). The administrator installs `vector`
when meaning search is wanted; the baseline migration installs the trusted text extensions, the
ICU collation, functions and report views.

Then limit who may connect ([the full steps, with the certificate](deployment.md#network-access-and-tls)).
For PostgreSQL on this same server, it listens only on this machine, the Docker bridge and the
address the office reaches, in `postgresql.conf`:

```ini
listen_addresses = 'localhost,172.17.0.1,203.0.113.10'
password_encryption = scram-sha-256
ssl = on
```

and `pg_hba.conf` lets each role in only from where it works, always over TLS (`hostssl`) with
SCRAM passwords. `172.18.0.0/16` stands for the Compose network's subnet and `198.51.100.0/24` for
the office network; never a line for `0.0.0.0/0`:

```text
local    all postgres                           peer
hostssl  rr  postgres          127.0.0.1/32     scram-sha-256
hostssl  rr  rr,rr_migrator    127.0.0.1/32     scram-sha-256
hostssl  rr  rr,rr_migrator    172.18.0.0/16    scram-sha-256
hostssl  rr  rr_report_reader  172.18.0.0/16    scram-sha-256
hostssl  rr  rr_report_reader  198.51.100.0/24  scram-sha-256
```

Keep port 5432 closed at the firewall to everyone but the office.

## 3. Get the code and write `.env`

```bash
git clone https://github.com/guillyham/Axion-Flow.git /opt/axion-flow
cd /opt/axion-flow
```

Create `/opt/axion-flow/.env` and make it readable only by you (`chmod 600 .env`). The values
below are placeholders:

```ini
# The app's user, and the migrator for the one-shot `migrate` container, over verified TLS.
# host.docker.internal is the Docker host; use the server's name for a remote PostgreSQL. The CA
# file is mounted into the containers (deployment.md, "Network access and TLS").
DATABASE_URL=postgresql://rr:app-password@host.docker.internal:5432/rr?sslmode=verify-full&sslrootcert=/run/rr-db-ca/ca.crt
MIGRATOR_DATABASE_URL=postgresql://rr_migrator:migrator-password@host.docker.internal:5432/rr?sslmode=verify-full&sslrootcert=/run/rr-db-ca/ca.crt

# The address people open. Must be https: with an https address the session cookie is HTTPS-only.
PUBLIC_URL=https://tasks.example.com

# openssl rand -hex 32   (exactly 64 hex characters). Optional: needed only for e-mail, bots and
# API credentials, and webhooks, whose secrets it encrypts; without it those features say the key
# is missing, and it can be added later. Keep a copy in the password manager, apart from the
# backups: if it is lost after secrets were saved, those cannot be read. To change it, see
# RR_SECRETS_KEY_PREVIOUS in docs/deployment.md.
RR_SECRETS_KEY=

COMPANY_TIMEZONE=America/Sao_Paulo
# The host port nginx is published on; the HTTPS proxy talks to it. It is plain HTTP, so it
# listens on loopback only; 0.0.0.0 is for a proxy on another machine (see "HTTPS in front").
WEB_PORT=8080
WEB_BIND_ADDRESS=127.0.0.1
```

A password with `@`, `:`, `/` or `#` must be URL-encoded in the two URLs. Every variable is listed
in the [README](../README.md#environment-variables). Older versions also asked for
`SESSION_SECRET`; nothing reads it any more (a session is a random token, stored only as a hash),
so an existing `.env` may keep it or drop it.

## 4. Start it

```bash
docker compose build migrate && docker compose build worker && docker compose build web
docker compose up -d
docker compose ps
```

Build the three images one at a time, as above: building them all at once (`up -d --build`) can
run a 4 GB server out of memory, since bundling the web app and installing packages each take a
large share of it. `migrate` builds `rr-api`, the image `api` runs.

`migrate` runs first, brings the database up to date and exits; `api` starts only if it succeeded,
and `worker` and `web` once the API is healthy. When something does not start,
`docker compose logs migrate` (or `api`) says why: a wrong password, an unsupported PostgreSQL
major version, a non-UTF8 database, a missing variable. `curl http://localhost:8080/healthz`
answers once nginx is up.

The containers are sized for 2 CPUs and 6 GB with PostgreSQL on the same machine: `api`,
`questions` and `worker` may use 1 GB each, `web` 256 MB, which leaves PostgreSQL and the system
the rest. With 4 GB everything starts, but a busy moment can run the server short. On a bigger
server, raise `mem_limit` and `cpus` in `docker-compose.yml`. A container that reaches its
limit is restarted, and `docker compose ps` shows it. The app containers run read-only, without
Linux capabilities, and each gets only the secrets it uses; their logs are rotated at 5 × 10 MB.
The base images are pinned by digest, so `docker compose up --build` always builds from the same
images; updating one is a change to its Dockerfile.

Create the company and its first admin (it asks for the password):

```bash
docker compose run --rm api node --import tsx src/seed-admin.ts --company "Example Company" --username admin --name "Admin Name"
```

`--email`, `--timezone` and `--password-stdin` are optional.

## 5. HTTPS in front

Put a reverse proxy with TLS in front of `web`. [Caddy](https://caddyserver.com/) gets and
renews the certificate by itself; `/etc/caddy/Caddyfile`:

```
tasks.example.com {
	# Browsers use HTTPS only for this address from now on (one year), even if someone types
	# http:// or a network tries to strip TLS. Add includeSubDomains only when every subdomain
	# of this name serves HTTPS.
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:8080
}
```

`web` sends the other security headers itself (Content-Security-Policy, `X-Frame-Options`,
`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), throttles sign-in attempts
per address, and never names its version. It takes the client's address from the proxy's
`X-Forwarded-For` only when the proxy connects from loopback or a private network.

Another proxy (nginx, a load balancer) must pass WebSocket upgrades on `/api/v1/live`, keep the
`Host` header, set `X-Forwarded-For` to the client's address, send `Strict-Transport-Security`,
and allow request bodies of at least **26 MB** on attachment uploads.

nginx's port is plain HTTP, so Compose publishes it on `127.0.0.1` only (`WEB_BIND_ADDRESS`): the
proxy on the same machine reaches it, nothing else does. Docker publishes ports past `ufw`, so
for a proxy on **another machine** set `WEB_BIND_ADDRESS=0.0.0.0` (or the server's private
address) and allow `WEB_PORT` from that proxy only, at the provider's firewall or in the
`DOCKER-USER` iptables chain. Leave only 80 and 443 open to everyone else.

**Client addresses.** The API learns who is connecting from `X-Forwarded-For`, and believes it
only from the proxies named in `TRUST_PROXY`: by default `loopback,uniquelocal`, the private
networks where Docker runs the bundled nginx (and where the Docker host itself appears). Logs and
the login throttle use that address; a client connecting from anywhere else is its own address,
whatever header it sends. The default fits this Compose setup with Caddy on the same server. Name
other proxies by address or network (`TRUST_PROXY=loopback,uniquelocal,203.0.113.10`), or narrow
the list to the Docker network (`172.18.0.0/16`, from `docker network inspect`); `none` trusts no
proxy. Networks wider than `/8` are refused. The proxy in front must set `X-Forwarded-For` itself
rather than pass on what the client sent (Caddy does by default).

**Failed logins.** After 5 failed logins for one username, or 30 from one client address, the
login answers `429` with `Retry-After`; the pause starts at 30 seconds and doubles with each
further failure, up to 15 minutes. A successful login clears the username's count, and a
restart of the API clears every count. The screen tells the person how long to wait.

Then, logged in as the admin: **Configurações › E-mail** for the SMTP server (notification
e-mails), then **Configurações › Importar** if you are coming from Runrun.it
([the import](importing-from-runrunit.md): people, teams and work, stopped and resumed as
needed), or people and teams by hand.

## 6. Spreadsheets (optional)

People read the `report_*` views through a read-only PostgreSQL user that sees nothing else, and
**everything** those views show: every project's tasks, comments and hours, whatever the app's
visibility rules say. Read the warning in [`database.md`](database.md#como-as-visões-funcionam)
before you hand its password to anyone.

Create it as the PostgreSQL superuser (`postgres`; the time, memory, temporary-file and connection
limits it sets need one), with `REPORT_READER_PASSWORD` set in your shell (`REPORT_READER_USER`
changes its name, default `rr_report_reader`). The `pg_hba.conf` above lets `postgres` in only
from this machine, so the container uses the host's network:

```bash
docker run --rm --network host -w /app/packages/db   -v /etc/postgresql/tls/ca.crt:/run/rr-db-ca/ca.crt:ro   -e DATABASE_URL='postgresql://postgres:administrator-password@127.0.0.1:5432/rr?sslmode=verify-full&sslrootcert=/run/rr-db-ca/ca.crt'   -e REPORT_READER_PASSWORD   rr-api node --import tsx src/report-reader.ts
```

Run it again after upgrading from a version without those limits.

Then hand out the connection details as [`database.md`](database.md) describes ("Para quem
administra o banco"), and open 5432 only to the addresses that need it.

## Sign-in and sessions

- **A session** is a random token in an `HttpOnly`, `SameSite=Lax` cookie; the database keeps only
  its SHA-256. The cookie is `Secure` whenever `PUBLIC_URL` is https, and always in production. A
  session lasts 30 days and is extended while it is used, but never beyond **90 days from the
  login**: then the person logs in again, however active they were.
- **Changes come only from the app's own pages.** A request that changes something with the
  session cookie and an `Origin` other than `PUBLIC_URL` (or the address it was sent to) gets
  403 `cross_origin_request`, even from another subdomain of your domain. API tokens and
  App-Key / User-Token pairs are not affected. If the app is reached at more than one address,
  set `PUBLIC_URL` to the one people use.
- **Lost or leaked password.** There is no e-mail reset: an administrator opens the person in
  **Configurações › Usuários** and, under **Acesso**, either **Redefinir senha** (a temporary
  password, typed or generated there, to pass on by a safe channel; the person is signed out
  everywhere and must choose their own at the next login) or **Encerrar sessões** (signed out
  everywhere, password unchanged). Deactivating a person, or giving them another permission
  profile, also signs them out everywhere at once, open live connections included. An
  administrator who has lost their own password asks another one, so keep at least two. A
  person added in **Adicionar usuário** gets an initial password (required, at least 8
  characters) and, likewise, chooses their own at the first login.

## Backups

Every night, back up the database **and** the files volume together (rows name the files),
encrypted, outside the app folder, and copied off the server. The model cache and the Runrun.it
import's cache can be downloaded again instead.

Keep the secrets apart from the backups. The database holds the SMTP password, API credentials
and webhook secrets encrypted with `RR_SECRETS_KEY`: a dump stored next to `.env` gives both
halves to whoever gets the folder. So `.env` (above all `RR_SECRETS_KEY`) goes into the company's
password manager once, and again whenever it changes, never into the nightly backups or the backup
folder.

**The backup key, once.** On your own computer, not the server, make an
[age](https://github.com/FiloSottile/age) key pair (`apt install age`, `brew install age` or
`winget install FiloSottile.age`):

```bash
age-keygen -o axion-flow-backup.key
```

It prints the public key (`age1…`). Store the whole `axion-flow-backup.key` file in the password
manager, separately from the server, and delete it from your computer. Only the public key goes
on the server, which can then encrypt backups but never read them:

```bash
sudo install -d -m 700 /etc/axion-flow /var/backups/axion-flow
echo 'age1…the public key…' | sudo tee /etc/axion-flow/backup-recipient.txt >/dev/null
sudo apt install age
```

(`gpg --encrypt --recipient <key id>` works the same way if your company already uses GnuPG keys;
keep its private key off the server too.)

**The nightly backup**, `/usr/local/sbin/axion-flow-backup` (`sudo chmod 700` it), run by root
from cron or a systemd timer:

```bash
#!/usr/bin/env bash
# Encrypted nightly backup of Axion Flow: the database and the uploaded files.
set -euo pipefail
umask 077
day=$(date +%F)
dir=/var/backups/axion-flow
recipients=/etc/axion-flow/backup-recipient.txt

sudo -u postgres pg_dump --format=custom rr | age -R "$recipients" >"$dir/rr-$day.dump.age"
docker run --rm -v axion-flow_rr-files:/files:ro alpine tar czf - -C /files . |
  age -R "$recipients" >"$dir/rr-files-$day.tgz.age"

# Keep two weeks here; the off-server copy keeps the history.
find "$dir" -name '*.age' -mtime +14 -delete
```

`pipefail` makes a failed `pg_dump` fail the script instead of leaving an empty file. The dump is
never written unencrypted, and the folder is readable by root only. The volume is named after the
app folder (`docker volume ls`). Copy `/var/backups/axion-flow` off the server every night (another
machine, an object storage bucket); the files there are already encrypted.

**The restore check**, once a month and after every change to the backup: on another machine,
with the key from the password manager, decrypt last night's files and restore them into a scratch
database, then run the read-only integrity report on it
([`deployment.md`](deployment.md#backups-and-recovery)):

```bash
age -d -i axion-flow-backup.key rr-2026-12-07.dump.age >rr.dump
age -d -i axion-flow-backup.key rr-files-2026-12-07.tgz.age | tar xzf - -C restored-files
```

Delete the decrypted copies and the key file when done. A backup that was never restored is not
known to work.

## Updating

```bash
cd /opt/axion-flow
git pull
docker compose build migrate && docker compose build worker && docker compose build web
docker compose up -d
```

Migrations run on every start, before the API, and only move forward: take a backup first. The
API and the worker must run the same revision (Compose builds and restarts both). To roll back,
restore that backup and check out the previous version; never the previous version alone.

A release that changes the search model or index version makes the worker reindex every task by
itself; stop old workers before replacing a model version ([history-search.md](history-search.md)).

Docker keeps each build step to reuse it next time. The images reinstall their dependencies
only when `pnpm-lock.yaml` or a dependency in a `package.json` changes, not for code or script
changes (`deploy/docker/dependency-manifests.mjs`). The cache still grows with every update. Check
`docker system df` now and then, and trim it to its newest few gigabytes with
`docker builder prune --keep-storage 5GB`. That keeps updates fast and frees the rest.

### Updating to the release where chain rules reach existing tasks

The release whose migration is `0021_chain_rules_reach_existing_tasks.sql`. When the worker first
starts after it, every board that has **Tarefas seguintes** rules applies them once to its open tasks
([features.md](features.md#when-a-boards-rule-changes)): tasks older than their rule, or created
without it while it was optional, get its steps. No task is created or deleted. Steps not created yet
can change: those the rule no longer has leave the task, unless someone gave them a person, a title or
hours there, and the others take the rule's order and its limits, except a limit set on the task.
Tasks whose steps were changed by hand keep theirs. Each change is in the task's Registro.
Look over the boards' rules before updating, and take the backup first.

### Updating to the release with permission reach

The release whose migration is `0020_permission_reach.sql`. What changes for people:
[permissions.md](permissions.md#the-conversion-of-old-profiles).

- **Take the backup first**, as above, and keep it until the checks below pass: it is the only way
  back to the previous version.
- **Update at a quiet time.** The migration locks the event history and the permission tables
  while it rebuilds an index, a few seconds for each million events, and the app waits meanwhile.
- **The first start of `api` converts the permission profiles**, by itself, before it answers. The
  worker starts after it: Compose waits until the API is healthy, about half a minute.
- **Without Docker**, keep this order: stop the old API, questions program and worker, migrate,
  start the new API, wait until `/api/v1/health` answers, start the new worker. A worker that runs
  before the conversion refuses the automations of people whose profile still holds the old switches.
- **`questions` may start at any moment after the migration**, before the API too: it converts
  nothing, only reads, and from the profiles it asks whose hours the person sees and whether they
  manage projects. A profile not converted yet answers both as it did before the update and as it
  does once converted. An old one left running ignores "da equipe" and adds up everybody's hours, so
  it stops with the old API.
- **Never run the old and the new API on the same database**, not even for a minute. The old one
  ignores reaches, so a board line at "os que administra" reads as every board, and it does not
  find the task switches it knows.
- Run the spreadsheet-user command again ([section 6](#6-spreadsheets-optional);
  `pnpm report-reader` on a development install). The spreadsheet user has no access to the new
  `report_justification_reasons` view until you do.

**What to check in the first minutes:**

1. `docker compose logs api` has three lines, when there were profiles to convert: "permission
   profiles converted to reaches", with the ids of the profiles that changed (`profileIds`), then
   how many of them gained and how many lost what the two accepted changes describe (profiles that
   edited only others' tasks now edit their own too; profiles that adjusted others' hours no longer
   do). Each changed profile has an event in Configurações › Log de atividades, with what it held
   before and after. There is no error line "permission profiles saved by an older version…": that
   one means an old API wrote to the database after the conversion. It names only the profiles that
   hold old switches again, so if an old API did run, check every profile in Perfis.
2. No profile is left to convert. This reads each profile, how many people are on it, whether it was
   converted, and its switches with their reaches; no line may say `NO`. On the bundled PostgreSQL,
   open `docker compose exec --user postgres db psql --dbname=rr` and paste it:

   ```sql
   SELECT
     listed.profile,
     listed.people_count,
     CASE
       WHEN stored.built_in_role = 'admin' OR stored.is_read_only THEN 'not needed'
       WHEN stored.has_reaches THEN 'yes'
       ELSE 'NO'
     END AS converted,
     listed.permissions
   FROM report_permission_profiles AS listed
   JOIN permission_profiles AS stored ON stored.id = listed.profile_id
   ORDER BY listed.company_name, listed.profile;
   ```

   A reach is in words after its switch, as `tasks.edit (todas)`. On Membro, unless your
   company had changed it, expect `tasks.edit`, `tasks.delete` and `tasks.assign` at `(todas)` and the
   four board lines, such as `boards.edit_stages`, at `(os que administra)`.
3. `docker compose ps` shows `worker` up and healthy.
4. Sign in as someone on **Membro**: a colleague's task opens and can be edited, Alocados offers
   everyone on the board, Eu › Ajustar saves an hour of their own, and Configurações do quadro shows
   its sections only on a board they administer.

**When something is wrong, fix it forward.** Restoring the backup loses everything done since the
update: tasks, comments, hours, files.

| What is wrong                                                       | What to do                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A profile does too much or too little                               | Correct its switches and reaches in Configurações › Perfis, or as an administrator over the API (`PATCH /api/v1/permission-profiles/:id` with `grants` and `reaches`). It counts from the person's next request, with no restart             |
| The conversion was cut off, or a line of the query says `NO`        | Start the API again (`docker compose restart api`): a company is converted whole or not at all, and the next start does what is left. If the API does not start, `docker compose logs api` says why; nothing of that company has changed     |
| The log names profiles saved by an older version                    | Stop the old API. Then set those profiles' switches and reaches again in Perfis: the first change to one drops the old switches it held                                                                                                      |
| The app itself cannot be used, and a newer version does not mend it | Only then the backup: stop everything, restore the database and the files from before the update, and check out the previous version. Checking out the previous version alone, on the converted database, gives people the wrong permissions |

### Repairs after an update

Some fixes come with a command that mends data an earlier version left wrong. Each one is a dry
run unless given `--apply`, writes through the app's own commands (so each change shows in the
task's Registro, made by "Sistema"), and is safe to run again. Take a backup first, run the dry
run, then the same command with `--apply`:

- Tasks that a board rule "Criar em outro quadro" created before 2026-12-10 came out without their
  source task's description. This fills each one from its source, inline images included, unless
  someone has written (or erased) its description since. The dry run lists task numbers only;
  `--company <id>` limits it to one company, `--since <YYYY-MM-DD>` to tasks created from that day.

  ```bash
  docker compose run --rm api node --import tsx src/maintenance/fill-rule-descriptions-cli.ts
  docker compose run --rm api node --import tsx src/maintenance/fill-rule-descriptions-cli.ts --apply
  ```

  A task whose description is open in someone's editor at that moment is listed as `being_edited`
  and left alone: run the command again later.

## When it feels slow

The API keeps a **lag log** (`RR_LAG_LOG_DIR`, the `rr-lag-log` volume): one JSON line for each slow
moment, in a file a day, for 14 days and at most 5 MB a day. A calm server writes nothing. Times are
UTC. To read the latest lines:

```bash
docker compose exec api sh -c 'tail -n 50 /var/lib/rr/lag-log/lag-*.jsonl'
```

| `kind`              | What happened                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| `slow_request`      | the API took 1 s or more to answer                                                                   |
| `abandoned_request` | the browser gave up waiting after 1 s or more                                                        |
| `server_strain`     | every 10 s while something is wrong; `reasons` says what (below)                                     |
| `browser_request`   | a person's browser took 2 s or more to load something                                                |
| `browser_page`      | opening or reloading the page took 2 s or more                                                       |
| `browser_frozen`    | the page could not react for 1 s or more, busy with its own work (Chrome and Edge only)              |
| `log_full`          | the day reached its limit; nothing more is written until the next one                                |

`reasons` of `server_strain`: `slow_request` (one is still running), `event_loop` (the API was busy
with one piece of work), `database_queue` (queries waiting for a free connection), `cpu_limit` (the
container reached its CPU limit) and `host_cpu` (the machine is short of CPU). `queries` lists what
the database had been running for a second or more and what each waited for: `Lock` is another save
holding the same row, `Client: ClientRead` a change the API has not finished.

`phases` of a browser line say where the time went: `queued` in the browser, `connecting`, `waiting`
for the server and the way there and back, `downloading`. A long `waiting` with no `slow_request`
for the same path and time means the network, not the server.

Lines hold paths and user ids, never searches, bodies or the values of a query.

## Questions run apart

Perguntar reads the whole history and runs the search model, so it has a container of its own,
`questions`: however many people ask, boards, tasks and saves keep the API's time and its database
connections.

- The API checks the login and passes the question on (`RR_QUESTIONS_URL`); `questions` checks the
  login again and answers. It also turns the search box's words into the vector that finds tasks by
  meaning. Nothing else calls it, and it publishes no port.
- One question runs at a time, on one database connection, and people take turns. The others wait,
  at most 30 of them, 3 of one person's and 30 s each; past that the person reads "Muitas perguntas
  agora". A single search is stopped after 10 s. Closing the assistant takes a waiting question out
  of the line.
- The container may use one processor and is last in line for them when the server is busy.
- With `questions` stopped, everything else works: the assistant says it is not answering, and
  searches go by words alone. `docker compose logs questions` says why.

Without `RR_QUESTIONS_URL` (development), the API answers questions itself, also one at a time.

## First-deployment checklist

- [ ] `docker compose ps`: `migrate` exited 0; `api`, `questions`, `worker` and `web` are up and healthy.
- [ ] Log in over HTTPS; the session survives a reload.
- [ ] `curl -sI https://tasks.example.com` shows `Strict-Transport-Security` and
      `Content-Security-Policy`, and no nginx version in `Server`.
- [ ] From another machine, `http://<server>:8080` does not answer.
- [ ] Open the same board in two browsers: a card moved in one moves in the other (the WebSocket
      gets through the proxy).
- [ ] Attach a 20 MB file to a task and download it again (body limits, files volume).
- [ ] Save the SMTP settings and receive a notification e-mail (`RR_SECRETS_KEY`).
- [ ] Reboot the server: everything comes back by itself.
- [ ] Restore last night's encrypted backup on another machine, with the key from the password
      manager, and run the integrity report on it.

## The bundled PostgreSQL

Everything in Compose, PostgreSQL included, on one server: the way to go when nobody runs a
PostgreSQL server for you. `docker-compose.bundled-postgres.yml` adds a `db` service
(PostgreSQL 17 with pgvector, so search also finds tasks by meaning) to the four containers above,
and changes those to use it. Sections 1 to 6 still apply, except section 2 (nothing to install)
and the backup script, which are replaced by what follows. The external-PostgreSQL install stays
the default and is unchanged.

> Like the rest of the Docker setup, this was written and reviewed on machines without Docker:
> the role and grant scripts are tested against a real PostgreSQL 17, but the containers have
> never been started together. Deploy it to a test server first and go through the checklist at
> the end of this section.

What it does differently:

- **The roles of [`deployment.md`](deployment.md) are made for you.** On the first start, with an
  empty data volume, `deploy/postgres/initdb/10-axion-flow.sh` creates `rr_migrator` (owns the
  database and its schema; `migrate` logs in as it), `rr` (the api and the worker: rows only) and
  the `rr` database, and installs `vector`. After every `migrate`, the one-shot `db-grants`
  container gives `rr` its grants again (`deploy/postgres/grant-runtime-role.sql`): read and write
  rows, never change the schema, and on `events` only add rows and set `dispatched_at`. The api and
  the worker start only after it succeeded. Nothing creates a person: the first admin comes from
  `seed-admin.ts`, as before, and the trial administrator can never be created (the bundled file
  switches the trial off and forces production mode, whatever `.env` says).
- **The database is never published on a host port.** It listens on the Compose network only,
  and `deploy/postgres/pg_hba.conf` replaces the image's own rules, which let any role in from any
  address: the app's roles and the spreadsheet reader from the Compose network, the `postgres`
  administrator only on the database container's own socket and loopback, SCRAM passwords always.
- **No TLS between the containers.** The TLS advice of [section 2](#2-prepare-postgresql)
  protects connections that cross a network. Here they never leave the server: container to
  container, through Docker's bridge in the kernel's memory. The only way in from outside is an
  SSH tunnel, which SSH encrypts. If the database ever moves to another machine, use the external
  install with TLS instead.
- **Memory limits for every container**, so the database, the api, the worker and nginx cannot
  starve each other on a small server ([below](#memory-and-connections)).

### `.env` for the bundled PostgreSQL

Clone the code as in [section 3](#3-get-the-code-and-write-env), then let the server generate the
secrets straight into `.env`, so they never appear on screen or in the shell's history:

```bash
cd /opt/axion-flow
umask 077
admin_password=$(openssl rand -hex 32)
migrator_password=$(openssl rand -hex 32)
app_password=$(openssl rand -hex 32)
cat >.env <<EOF
# Read docker-compose.yml and the bundled PostgreSQL together, in every docker compose command.
COMPOSE_FILE=docker-compose.yml:docker-compose.bundled-postgres.yml

# The database's passwords (hex, so they need no URL encoding). The first start creates the
# roles with them; changing them here later does not change them in the database.
RR_DB_ADMIN_PASSWORD=${admin_password}
RR_DB_MIGRATOR_PASSWORD=${migrator_password}
RR_DB_APP_PASSWORD=${app_password}

# docker-compose.yml asks for these two; the bundled file builds the same URLs itself.
DATABASE_URL=postgresql://rr:${app_password}@db:5432/rr
MIGRATOR_DATABASE_URL=postgresql://rr_migrator:${migrator_password}@db:5432/rr

# Only for e-mail, bots and API credentials, and webhooks; leave it out if you use none of them
# (it can be added later; to change it, see RR_SECRETS_KEY_PREVIOUS in docs/deployment.md).
RR_SECRETS_KEY=$(openssl rand -hex 32)

PUBLIC_URL=https://tasks.example.com
COMPANY_TIMEZONE=America/Sao_Paulo
WEB_PORT=8080
WEB_BIND_ADDRESS=127.0.0.1
EOF
unset admin_password migrator_password app_password
```

Change `PUBLIC_URL` to the real address, then put a copy of the whole `.env` in the company's
password manager, apart from the backups: a restore needs the same `RR_SECRETS_KEY`, if one is
set.

Two optional lines, read before the first start: `RR_COMPOSE_SUBNET` (default `172.29.57.0/24`)
and `RR_DB_ADDRESS` (default `172.29.57.10`), the Compose network and the database's fixed address
on it, which the spreadsheet tunnel uses. Change both together only if another network on the
server already uses that range (`ip route`); after the first start, a change needs
`docker compose down` and `up` again.

### Start it and make the first admin

```bash
docker compose build migrate && docker compose build worker && docker compose build web
docker compose up -d
docker compose ps
```

`db` starts and becomes healthy (the first time, `docker compose logs db` says
`Axion Flow: roles rr_migrator and rr and database rr created.`), `migrate` and `db-grants` run
and exit 0, then `api` starts, and `worker` and `web` once it is healthy. Then create the company and its first admin
exactly as in [section 4](#4-start-it):

```bash
docker compose run --rm api node --import tsx src/seed-admin.ts --company "Example Company" --username admin --name "Admin Name"
```

HTTPS in front is [section 5](#5-https-in-front), unchanged, or Caddy in Compose as
[`install.sh`](#install-with-one-command) sets it up: add `docker-compose.caddy.yml` to the end of
`COMPOSE_FILE`, with `RR_SITE_ADDRESS` (the domain) and `RR_CADDY_CONFIG=Caddyfile` in `.env`.

### Memory and connections

The limits, for 2 CPUs and 6 GB with everything on the server:

| Container           | Memory  | Why                                                                                                   |
| ------------------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `db`                | 1.5 GB  | 1 GB of shared buffers, plus up to 50 connections, maintenance and autovacuum memory                  |
| `api`               | 768 MB  | Node; exports and imports take the most                                                               |
| `questions`         | 1 GB    | Node and the local search model (about 130 MB of weights), for Perguntar and the search box           |
| `worker`            | 1 GB    | the same model, indexing tasks: at 768 MB an import's indexing held up notifications for minutes      |
| `web`               | 128 MB  | nginx serving the built files: tens of MB in use                                                      |
| `caddy`             | 96 MB   | HTTPS in front, when `install.sh` adds it: tens of MB in use                                          |
| `migrate`           | 512 MB  | runs only before the app starts                                                                       |
| `db-grants`         | 64 MB   | `psql`, for a second, before the app starts                                                           |
| **left for Linux**  | ~1.5 GB | 6 GB minus the first six: the kernel, Docker, SSH, the nightly backup, building new versions          |

PostgreSQL's settings, on the `db` command line in `docker-compose.bundled-postgres.yml`:

- `shared_buffers=1GB`: PostgreSQL's own cache, a quarter of the machine's memory, the usual
  starting point.
- `effective_cache_size=1536MB`: only the planner's guess of how much of the database is cached.
  The container's 1.5 GB limit also caps the kernel's page cache for its files, so it is
  1 GB of shared buffers plus what that limit leaves, not the 2.5 GB a server without the app
  would use.
- `work_mem=12MB`: memory per sort or hash, so one query may use a few of these; 12 MB keeps
  many connections inside the limit. The spreadsheet reader gets 16 MB through its own role.
- `max_connections=50`: the api uses up to 8 connections plus 4 for custom reports, questions 3, the worker
  8, spreadsheets 10 (the reader's own limit), backups and maintenance a few: about 38 at the
  busiest. Each allowed connection costs memory, so not the default 100.
- `maintenance_work_mem=128MB` and `autovacuum_work_mem=64MB`: index builds and vacuum, without
  letting each autovacuum worker take 128 MB.
- `max_parallel_workers_per_gather=1`: two CPUs shared with the app; one helper per query.
- `random_page_cost=1.1`: SSD storage. On spinning disks, remove that line.
- `shm_size: 256m`: room in `/dev/shm` for parallel queries (Docker gives 64 MB).

A container that reaches its limit is restarted alone; `docker compose ps` shows the restarts
and `docker inspect --format '{{.State.OOMKilled}}' <container>` says whether memory was the cause.
On a bigger server, or to change a limit, put the changes in your own file (for example
`docker-compose.local.yml` with `services: api: mem_limit: 1g`) and add it to the end of
`COMPOSE_FILE`, so `git pull` never conflicts with your edits.

### Spreadsheets through an SSH tunnel

The read-only spreadsheet user works as in [section 6](#6-spreadsheets-optional), with what it
shows: read the warning there first. Creating it needs the `postgres` administrator, which may
log in over TCP only from inside the database container, so the setup runs in that container's
network:

```bash
cd /opt/axion-flow
read -rsp 'RR_DB_ADMIN_PASSWORD from .env: ' admin_password && echo
read -rsp 'A new password for the spreadsheet user (openssl rand -hex 32): ' REPORT_READER_PASSWORD && echo
export REPORT_READER_PASSWORD
DATABASE_URL="postgresql://postgres:${admin_password}@127.0.0.1:5432/rr" \
  docker run --rm --network "container:$(docker compose ps -q db)" -w /app/packages/db \
  -e DATABASE_URL -e REPORT_READER_PASSWORD rr-api node --import tsx src/report-reader.ts
unset admin_password REPORT_READER_PASSWORD
```

Keep the default name `rr_report_reader`: `pg_hba.conf` lets only that name in. For
**Relatórios › Personalizados**, add the same password to `.env` and restart the api:

```ini
# `password`: the spreadsheet user's password, as set above.
REPORT_READER_DATABASE_URL=postgresql://rr_report_reader:password@db:5432/rr
```

People's spreadsheets reach the database through an SSH tunnel, never an open port. Make an
account on the server that can do nothing but that tunnel:

```bash
sudo adduser --disabled-password --gecos '' --shell /usr/sbin/nologin axion-reports
sudo install -d -m 700 -o axion-reports -g axion-reports ~axion-reports/.ssh
# Each person's SSH public key, one per line; remove a line to take the access away.
sudo nano ~axion-reports/.ssh/authorized_keys
sudo chown axion-reports:axion-reports ~axion-reports/.ssh/authorized_keys
```

and limit it in `/etc/ssh/sshd_config.d/axion-reports.conf` (then `sudo sshd -t` and
`sudo systemctl reload ssh`):

```text
Match User axion-reports
    AllowTcpForwarding local
    PermitOpen 172.29.57.10:5432
    PermitTTY no
    X11Forwarding no
    AllowAgentForwarding no
    ForceCommand /usr/sbin/nologin
```

On the person's computer (OpenSSH comes with Windows, macOS and Linux), while the spreadsheet is
in use:

```bash
ssh -N -L 127.0.0.1:5433:172.29.57.10:5432 axion-reports@tasks.example.com
```

The spreadsheet then connects to host `127.0.0.1`, port `5433`, database `rr`, user
`rr_report_reader`, without SSL (the tunnel encrypts). [`database.md`](database.md) ("Para quem
administra o banco") has the rest of what to hand out.

### Backups of the bundled PostgreSQL

The same rules as [Backups](#backups): every night, the database and the files together,
encrypted with an age public key whose private half lives only in the password manager, never
next to `.env`. Make the key once as described there ("The backup key, once"), then install
`deploy/backup.sh` outside the app folder (so a `git pull` never changes what root runs) and run
it from cron:

```bash
sudo install -d -m 700 /etc/axion-flow /var/backups/axion-flow
echo 'age1…the public key…' | sudo tee /etc/axion-flow/backup-recipient.txt >/dev/null
sudo apt install age
sudo install -m 700 -o root -g root /opt/axion-flow/deploy/backup.sh /usr/local/sbin/axion-flow-backup
echo '30 2 * * * root /usr/local/sbin/axion-flow-backup >>/var/log/axion-flow-backup.log 2>&1' |
  sudo tee /etc/cron.d/axion-flow-backup >/dev/null
sudo /usr/local/sbin/axion-flow-backup   # once now, to see it work
ls -l /var/backups/axion-flow
```

Each night it writes `rr-<date>.dump.age` (`pg_dump --format=custom`, run inside `db`) and
`rr-files-<date>.tgz.age` (the `rr-files` volume, read through `api`), each piped straight into
`age`: nothing unencrypted touches the disk, and a failed step leaves no file that looks like a
backup. It keeps two weeks; copy `/var/backups/axion-flow` off the server every night (another
machine, an object storage bucket), the files are already encrypted. Not in it: `.env` (the
password manager), the model cache (downloaded again) and the roles (the first start makes them
again from `.env`). When an update changes `deploy/backup.sh`, run the `install` line again.

### Restore

On a new server, or after losing the volumes, as a user that may run `docker`:

1. Install Docker and `age`, clone the code into `/opt/axion-flow` and check out the version that
   made the backup (or a later one).
2. Write `.env` from the copy in the password manager. `RR_SECRETS_KEY`, if set, must be the same
   one; the database passwords may be new.
3. Start only the database, on its empty volume, and wait until `docker compose ps db` says
   `healthy`:

   ```bash
   docker compose up -d db
   ```

4. Put the backup key on the server for as long as the restore takes, readable by root only:

   ```bash
   sudo install -m 600 /dev/null /root/axion-flow-backup.key
   sudo nano /root/axion-flow-backup.key   # paste it from the password manager
   ```

5. Restore the database. `--no-privileges` leaves out the grants, which name roles the new server
   may not have yet (the spreadsheet reader); `db-grants` gives the app's back on the next start:

   ```bash
   sudo age --decrypt --identity /root/axion-flow-backup.key rr-2026-12-07.dump.age |
     docker compose exec -T --user postgres db pg_restore --dbname=rr --no-privileges --single-transaction --exit-on-error
   ```

6. Restore the files:

   ```bash
   sudo age --decrypt --identity /root/axion-flow-backup.key rr-files-2026-12-07.tgz.age |
     docker compose run --rm --no-deps -T api tar --extract --gzip --file=- --directory=/var/lib/rr/files
   ```

7. Delete the key and start everything; `migrate` brings an older backup up to date:

   ```bash
   sudo shred -u /root/axion-flow-backup.key
   docker compose up -d
   ```

8. If people used spreadsheets, create the spreadsheet user again
   ([above](#spreadsheets-through-an-ssh-tunnel)), with the password `.env` names.
9. Run the read-only integrity check on what you restored:

   ```bash
   docker compose run --rm --no-deps -w /app/packages/db api node --import tsx src/integrity-check.ts
   ```

To restore over an install that still runs, take a backup of its current state first, then
`docker compose down` and remove its two volumes (`docker volume ls` shows their names, such as
`axion-flow_rr-database` and `axion-flow_rr-files`; `docker volume rm` deletes them for good),
and follow the steps from 3. The monthly restore check is the same steps on another machine,
never the production server.

### Upgrades

```bash
cd /opt/axion-flow
sudo /usr/local/sbin/axion-flow-backup
git pull
docker compose build migrate && docker compose build worker && docker compose build web
docker compose up -d
```

The database's image changes only with a release that says so. A new PostgreSQL 17 build restarts
on the same data; a new major version (18) needs a dump and a restore, which that release will
describe. Never change the `db` image's version by hand.

### Changing a database password

The first start is the only time the passwords in `.env` reach the database. To change one, set
it in PostgreSQL (it asks for the new password twice), then in `.env`, then restart:

```bash
docker compose exec --user postgres db psql --dbname=rr --command='\password rr'
docker compose up -d
```

(`rr` is `RR_DB_APP_PASSWORD`, `rr_migrator` is `RR_DB_MIGRATOR_PASSWORD`, `postgres` is
`RR_DB_ADMIN_PASSWORD`.) Update the copy in the password manager too.

### Checklist for the bundled PostgreSQL

Besides the [first-deployment checklist](#first-deployment-checklist):

- [ ] `docker compose ps`: `db` is healthy; `migrate` and `db-grants` exited 0.
- [ ] `sudo ss -ltnp | grep 5432` on the server shows nothing: no host port.
- [ ] `docker compose exec --user postgres db psql --dbname=rr --command='\dp events'` shows `rr`
      with `ar` and `dispatched_at` with `w`: add and read, and update only that column.
- [ ] `docker stats --no-stream` shows each container under its limit after a working day.
- [ ] The nightly backup wrote both files, and the restore above works on another machine.
- [ ] A spreadsheet connects through the SSH tunnel, and `axion-reports` cannot open a shell.

## The local trial

With Node 24 and Docker Compose installed, from a fresh clone:

```sh
node scripts/init-trial.ts
docker compose --profile with-postgres up -d --build
```

Open **http://localhost:8080**. The first command creates fresh secrets in a private local
`.env` and refuses to overwrite an existing one. The optional PostgreSQL 17 server
(`pgvector/pgvector:pg17`) uses a named volume; no database port is published. The HTTP trial
binds only to loopback and sets the container runtime to development so local browser cookies
work. The one-shot migrator creates `trial-admin` only when that trial database is empty. Open
your local `.env` to find its generated `RR_TRIAL_ADMIN_PASSWORD`; it is never printed in startup
logs. Existing companies and users are left untouched. The trial flag refuses production mode
and any database host other than the Compose service `postgres`. `with-mysql` is an old alias of
the same profile; it does not start MySQL.

To turn a trial into a production install, use an external database with the dedicated roles,
HTTPS and the default production runtime, and remove the trial's `RR_DOCKER_NODE_ENV`,
`RR_TRIAL_BOOTSTRAP` and `RR_TRIAL_ADMIN_PASSWORD` settings.
