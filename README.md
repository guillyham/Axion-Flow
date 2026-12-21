# Axion Flow

[![CI](https://github.com/guillyham/Axion-Flow/actions/workflows/ci.yml/badge.svg)](https://github.com/guillyham/Axion-Flow/actions/workflows/ci.yml)

Axion Flow is a task and time tracker for teams that you run on your own server. It is open
source, under the [MIT license](LICENSE).

We built it to replace a hosted tracker (Runrun.it) that had become too expensive for our team.
So it covers what a working team uses every day: boards and sprints, timers on tasks, and a way
to check whether the next sprint fits the hours people actually have. Besides itself it needs
one service, PostgreSQL. The database is laid out so that people can pull their own reports into
a spreadsheet without asking a developer.

It was designed for one company of tens to a few hundred people. There is no sign-up, billing or
multi-company hosting. A few more things to know before you try it:

- The interface is in Brazilian Portuguese only. All of its text goes through i18next, so a
  translation is possible, but nobody has written one yet.
- There is no stable release yet, and the Docker setup has not run in production. Try it on a
  test server first.
- Inside the code it is still called RR: the `@rr/*` packages, the `rr` database, the `RR_*`
  environment variables and the `rr-` temporary folders.

[Source and issues](https://github.com/guillyham/Axion-Flow) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Features in detail](docs/features.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark.png">
  <img src="docs/images/board-light.png" alt="A sprint board in Axion Flow: Backlog, Trabalhando, Revisão and Pausada columns with task cards showing project, type, tags, assignees, estimates and a running timer">
</picture>

<sub>A sprint board. All names, clients and tasks in these screenshots are made up.</sub>

## Contents

- [What it does](#what-it-does)
- [How it is built](#how-it-is-built)
- [Try it locally](#try-it-locally)
- [Install it on a server](#install-it-on-a-server)
- [Environment variables](#environment-variables)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)
- [Documentation](#documentation)

## What it does

Work lives on boards. Each column decides what happens to the clock while a task sits in it: a
backlog doesn't count time, a working column does, a paused column stops it, and a done column
delivers the task. A board can also be a sprint, with dates and charts (burndown, burnup, scope
changes, cumulative flow, cycle time) drawn from the task history.

Tasks have what you would expect: comments, attachments, followers, tags, priorities, estimates,
links to other tasks and a full history. They can also have a chain of follow-ups. A board can
say that every implementation task is followed by a review and then a test (implementação →
revisão → teste). When someone delivers the first task, they are asked whether to create the
next one.

To track time, you press play on a task. You can have only one timer running, and it counts only
during your work schedule, so a timer left on over lunch or overnight doesn't pile up hours.
Company holidays, personal days off and vacations are on the calendar, and you can also add time
by hand.

Sprint capacity (**Capacidade** in the app) puts those schedules next to the estimates. For each
sprint you see who is in it, how many hours each person really has after holidays and time off,
what is estimated, what isn't, and who is overbooked. The **Equipes** screen shows free hours
across all running sprints.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/capacity-dark.png">
  <img src="docs/images/capacity-light.png" alt="The Capacidade window for a two-week sprint: 400 hours of capacity, hours allocated per person, and one person 7 hours over">
</picture>

Then there are rules. Column rules keep a task out of a column until it has what the column
needs, such as a `.sql` attachment or a line of text in the description. Each person can set up
their own automations ("when a task I'm on is delivered, tag it and notify me") and try them on a
task before relying on them. Board rules can create a task on another board when a task reaches
a column, for example on the current sprint of the team that reviews the work. The hours for that
new task are planned on the original one, and they show up in the target sprint's capacity.

Search finds tasks by number, by words and, if your PostgreSQL has pgvector, by meaning. On top
of it sits **Perguntar** ("ask"): you ask about the history in Portuguese, such as "quais tarefas
do cliente Acme foram entregues semana passada?" or "quantas horas?", and get back the matching
tasks, exact counts and quoted passages. No language model writes the answers. The meaning search
uses a small model that runs on your server's CPU, and no task text is sent anywhere.

For integrations, the web app uses the same REST API you can use (`/api/v1`). The app documents
it, and you can download it as a Postman collection. Bot accounts read through the API, webhooks
send signed events to other systems, and seven read-only MCP tools let assistants such as Claude
Code or Codex look up the tasks a bot can see.

If you are coming from Runrun.it, an administrator brings people, teams, clients, projects,
boards, tasks, comments and attachments over in **Configurações › Importar**: they type a Runrun.it
administrator's App Key and Token do usuário (used for that run only, never saved), switch on what
to bring, and may give the imported people a Senha inicial they change at their first sign-in. The
import can be stopped and resumed; `pnpm import:runrunit` does the same from the command line. A
compatibility API,
so that old Runrun.it integrations would only need a new base URL, is planned but not built; its
path, `/api/v1.0`, is reserved.

Finally, the database is meant to be read by people. The `report_*` views use names instead of
ids, the company's time zone and hours instead of seconds. A read-only PostgreSQL user sees only
those views, so Excel, LibreOffice or Google Sheets can connect to them directly.
[`docs/database.md`](docs/database.md) explains each view column by column, with example queries
(it is written in Portuguese).

There is more: screens update live, notifications arrive in the app and by e-mail, and there are
permission profiles, time reports by client and project, XLSX export of task lists, and light and
dark themes. [Features in detail](docs/features.md) goes through all of it.

## How it is built

PostgreSQL is the only server: no Redis, no message queue. Every change goes through a command
that writes its rows and a permanent `events` row in the same transaction. A worker process picks
up those events to send notifications, run automations, deliver webhooks and update the search
index. The same events feed the task history, the sprint charts and the live updates in the
browser.

Who can see what is decided in one place, `packages/db/src/visibility.ts`. If you cannot see
something, the API says it doesn't exist (404) instead of saying you aren't allowed (403).

```
browser ──► web (nginx: the built React app; proxies /api and the /api/v1/live WebSocket)
                │
                ▼
             api (Fastify, /api/v1, /api/v1/mcp) ──► PostgreSQL 17+ ◄── worker (outbox: notifications,
                │                                                 │       file cleanup, webhooks,
                └──────────── uploaded files folder ──────────────┘       automations, search index)
```

It is TypeScript (strict) on Node 24, in a pnpm workspace: a Fastify API, the worker, a React 19
and Vite web app (TanStack Router and Query, i18next), Drizzle on PostgreSQL 17 or newer, an MCP
server, and tests in Vitest and Playwright.

## Try it locally

With Node 24 and Docker Compose installed, from a fresh clone:

```sh
node scripts/init-trial.ts
docker compose --profile with-postgres up -d --build
```

Open **http://localhost:8080** and sign in as `trial-admin`. Its password was generated into
`.env` as `RR_TRIAL_ADMIN_PASSWORD`; `init-trial.ts` won't overwrite an `.env` you already have.
The trial runs its own PostgreSQL (with pgvector) in a Docker volume and listens only on
localhost. It is for trying things out, not for production;
[the local trial](docs/self-hosting.md#the-local-trial) explains what it changes.

## Install it on a server

One command, on a Linux server with Docker Engine and its compose plugin (2 CPUs, 6 GB RAM and
10 GB free disk are enough):

```bash
git clone https://github.com/guillyham/Axion-Flow.git /opt/axion-flow
cd /opt/axion-flow
./install.sh
```

It checks the server, writes `.env` with fresh secrets (readable only by you), starts PostgreSQL,
the app and Caddy for HTTPS in Compose, waits until everything answers, and ends with
**Sistema está pronto para o uso**, the link and the first login: user `admin`, password `admin`.
Anyone could guess that one, so `admin` can only manage users: sign in, create your own
administrator, then delete `admin` with **Excluir** on its row (or in the database); until then
the top bar shows a **!**. Coming from Runrun.it? Sign in as your administrator and bring people
and work over in **Configurações › Importar** ([details](docs/importing-from-runrunit.md)). Keep a
copy of `.env` in the company's password manager.

Without a domain the link is `https://<the server's IP>` with a certificate of the installation's
own (the browser warns once). `./install.sh --domain tasks.example.com` gets a real certificate
instead, and `--own-proxy https://…` leaves HTTPS to a proxy you already run. Backups are set
up afterwards, in Configurações › Backup; `./install.sh --help` lists everything. Later,
`./install.sh upgrade` runs the in-app backup, pulls, rebuilds and migrates, and
`./install.sh backup` runs a backup now. [`docs/self-hosting.md`](docs/self-hosting.md#install-with-one-command)
says what it does, step by step.

### Step by step, with your own PostgreSQL

This is the short version of installing by hand. [`docs/self-hosting.md`](docs/self-hosting.md)
has every step in full, the HTTPS proxy settings and a checklist for the first deployment.

You need a Linux server with Docker Engine and the compose plugin (2 CPUs and 6 GB RAM are enough
to start), a domain name for HTTPS, and PostgreSQL 17 or newer with UTF8, ICU, `unaccent` and
`pg_trgm`. We test on 17 and 18; older releases are refused at start. pgvector is optional:
without it, search works on words only.

1. **Prepare PostgreSQL.** Create a schema owner (`rr_migrator`) and a runtime user (`rr`) with
   the grants in [`docs/deployment.md`](docs/deployment.md). If you want meaning search, have an
   administrator install `vector`.
2. **Get the code and write `.env`.** Clone the repository and create `.env` next to
   `docker-compose.yml` (`chmod 600 .env`). It needs at least `DATABASE_URL`,
   `MIGRATOR_DATABASE_URL` and `PUBLIC_URL` (https). Add `RR_SECRETS_KEY` for e-mail, bots and
   API credentials, and webhooks; it can also be added later. See
   [Environment variables](#environment-variables).
3. **Start it.**

   ```bash
   docker compose build migrate && docker compose build worker && docker compose build web
   docker compose up -d
   docker compose ps
   ```

   The three images are built one at a time: building them all at once can run a 4 GB server
   out of memory. `migrate` updates the database and exits, then `api` starts, and `worker`
   and `web` once it is healthy (nginx, on `127.0.0.1:8080` by default: `WEB_BIND_ADDRESS` and `WEB_PORT`). If something
   doesn't come up, `docker compose logs migrate` usually says why.

4. **Create the company and its first admin.** It asks for the password:

   ```bash
   docker compose run --rm api node --import tsx src/seed-admin.ts --company "Example Company" --username admin --name "Admin Name"
   ```

5. **Put HTTPS in front** with a reverse proxy such as Caddy or nginx, on the same machine. It
   has to pass WebSocket upgrades on `/api/v1/live`, accept uploads of at least 26 MB and send
   `Strict-Transport-Security` ([the Caddyfile](docs/self-hosting.md#5-https-in-front)). nginx's
   port is plain HTTP, so it listens on loopback only; set `WEB_BIND_ADDRESS=0.0.0.0` only for a
   proxy on another machine, and firewall the port to that machine. Then sign in as the admin,
   set up e-mail in **Configurações › E-mail**, and import people, teams and work from Runrun.it
   in **Configurações › Importar** ([details](docs/importing-from-runrunit.md)), or add people
   and teams by hand.

If people want spreadsheets, create the
[read-only spreadsheet user](docs/self-hosting.md#6-spreadsheets-optional). After importing a
long history, [build the search index once](docs/history-search.md#enabling-it).

### Upgrades

```bash
git pull
docker compose build migrate && docker compose build worker && docker compose build web
docker compose up -d
```

Migrations run on every start, before the API, and they only go forward, so **take a backup
first**. The API and the worker must run the same version; Compose rebuilds both. To roll back,
restore the backup and check out the previous version.

### Backups

The app makes its own backups, set up in **Configurações › Backup** (administrators only, in a
browser session). Every night, at the hour you choose, the worker writes one encrypted file,
`axion-flow-backup-YYYY-MM-DD-HHmm.tar` (`-2`, `-3`… when two backups start in the same
minute; the time is the company's time zone), with the database and the uploaded files. It keeps
the
newest 14 on the server (the `rr-backups` volume), copies each one to an S3-compatible bucket
and/or an SFTP server, e-mails the administrators when a backup or a copy fails, and shows a **!**
in the top bar when backups are not set up, overdue or failed. On a database restored or copied
from another server, or with a backups folder made again or moved (it carries a hidden
`.installation-id`), backups pause until an administrator presses **Ativar backups neste
servidor**, so a test copy never writes into the original server's destinations.

**The key.** In that screen, **Gerar chave** makes an [age](https://github.com/FiloSottile/age)
key pair in the browser and downloads the private half as `axion-flow-backup-key.txt`. Put that
file in the company's password manager, never on the server or next to `.env`: the server keeps
only the public key, so it cannot read its own backups, and without the file no backup opens. Keep
`.env` out of the backups too: its `RR_SECRETS_KEY` unlocks the SMTP password, API credentials and
webhook secrets the database stores, so it goes into the password manager as well, apart from the
key.

Add at least one destination off the server (S3-compatible storage or SFTP), press **Fazer backup
agora** once and check the copies. The app never deletes copies at a destination: give the bucket a
lifecycle rule. [`docs/self-hosting.md`](docs/self-hosting.md#backups) has the disk to plan for
(about 380 MB per backup today, 14 kept), the destinations in detail and how to move from the old
nightly script.

**Restoring.** **Restaurar backup**, in the same screen, takes the key file and a downloaded backup,
checks the whole file, shows what is in it beside what is here now, and puts it in place of the
current data once the administrator types `RESTAURAR`. What was here is backed up first, the app
is closed to everyone meanwhile, and either all of it is replaced or nothing is
([how it works](docs/self-hosting.md#restoring-from-the-app)). The
[steps by hand](docs/self-hosting.md#restoring-by-hand) are for a server whose app does not start.
Practise one of them on another machine now and then ([`docs/deployment.md`](docs/deployment.md#backups-and-recovery)).

### Step by step, with the bundled PostgreSQL

What `install.sh` does, by hand: PostgreSQL in Compose too, for one server without a database of its own (2
CPUs and 6 GB RAM): `docker-compose.bundled-postgres.yml` adds PostgreSQL 17 with pgvector,
creates the `rr_migrator` and `rr` roles with the grants of
[`docs/deployment.md`](docs/deployment.md) on the first start, never publishes the database on a
host port, and sets memory limits for every container.
[`docs/self-hosting.md`](docs/self-hosting.md#the-bundled-postgresql) has every step: the `.env`
(generated with `openssl rand`), memory settings, spreadsheets through an SSH tunnel, backups,
restore and upgrades.

1. **Get the code and write `.env`** with `COMPOSE_FILE`, three database passwords and the usual
   secrets ([the generating command](docs/self-hosting.md#env-for-the-bundled-postgresql)). Keep a
   copy of `.env` in the company's password manager.
2. **Start it and create the first admin**, as in the steps above:

   ```bash
   docker compose build migrate && docker compose build worker && docker compose build web
   docker compose up -d
   docker compose run --rm api node --import tsx src/seed-admin.ts --company "Example Company" --username admin --name "Admin Name"
   ```

3. **Put HTTPS in front**, as in the steps above, or add `docker-compose.caddy.yml` to
   `COMPOSE_FILE` as `install.sh` does.
4. **Set up the backups** in Configurações › Backup (key, destination, Fazer backup agora) and
   try a restore on another machine
   ([backups](docs/self-hosting.md#backups-of-the-bundled-postgresql)).

## Environment variables

`pnpm dev` reads `.env` and fills in what is missing, `docker compose` reads the `.env` next to
`docker-compose.yml`, and everything else reads only the process environment.
[`.env.example`](.env.example) has comments for each one.

| Variable                     | Needed                                        | Meaning                                                                                                                                                                                                                               |
| ---------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`               | yes (not for `pnpm dev`)                      | `postgresql://user:password@host:port/database`, PostgreSQL 17+; URL-encode `@ : / #` in passwords                                                                                                                                    |
| `MIGRATOR_DATABASE_URL`      | compose, recommended                          | the schema-changing user for `migrate`; `DATABASE_URL` when unset                                                                                                                                                                     |
| `PUBLIC_URL`                 | yes (not for `pnpm dev`)                      | the address people open the app at; https in production                                                                                                                                                                               |
| `RR_SECRETS_KEY`             | for e-mail, bots/API credentials and webhooks | 64 hex characters (`openssl rand -hex 32`); encrypts the secrets those features store. Can be set later. Keep it apart from the backups                                                                                               |
| `RR_SECRETS_KEY_PREVIOUS`    | no                                            | after a key change: the old key(s), comma-separated, so values they encrypted still open; new ones use `RR_SECRETS_KEY` ([deployment](docs/deployment.md))                                                                            |
| `COMPANY_TIMEZONE`           | no                                            | IANA zone for schedules and reports (default `America/Sao_Paulo`)                                                                                                                                                                     |
| `NODE_ENV`                   | no                                            | `production` makes cookies HTTPS-only (compose sets it); an https `PUBLIC_URL` does too, whatever this says                                                                                                                           |
| `PORT`, `HOST`               | no                                            | where the API listens (default `3000`, `0.0.0.0`)                                                                                                                                                                                     |
| `TRUST_PROXY`                | no                                            | proxies whose `X-Forwarded-For` the API believes (default `loopback,uniquelocal`, the bundled nginx); `none` trusts no proxy ([self-hosting](docs/self-hosting.md#5-https-in-front))                                                  |
| `WEB_PORT`                   | no                                            | compose: the host port of the web container (default `8080`)                                                                                                                                                                          |
| `WEB_BIND_ADDRESS`           | no                                            | compose: the address that port listens on (default `127.0.0.1`); `0.0.0.0` only for a proxy on another machine                                                                                                                        |
| `RR_FILES_DIR`               | no                                            | uploaded files (default `.data/files`; compose uses the `rr-files` volume)                                                                                                                                                            |
| `RR_MODELS_DIR`              | no                                            | the local search model's cache (default `.data/models`; compose uses the `rr-models` volume)                                                                                                                                          |
| `RR_MODELS_OFFLINE`          | no                                            | `true` forbids model downloads once the cache is filled                                                                                                                                                                               |
| `RR_WEBHOOKS_ALLOW_PRIVATE`  | no                                            | worker only: `true` allows webhooks to private or local addresses. Leave `false` in production                                                                                                                                        |
| `RR_SEARCH_BACKLOG_HOURS`    | no                                            | worker only: when the search backlog is indexed, as `00:10-07:00` in the company's time zone, every day (edits any time). Default `always`; compose `00:10-07:00`                                                                     |
| `RR_SMTP_ALLOW_PRIVATE`      | no                                            | API: `true` lets the SMTP gateway of Configurações › E-mail be on a private or local address (a relay on your network); default `false`                                                                                               |
| `RR_BACKUPS_DIR`             | no                                            | where the worker keeps the backups made in Configurações › Backup (default `.data/backups`; compose: the `rr-backups` volume). Always age-encrypted files, never plain data                                                           |
| `RR_BACKUPS_ALLOW_LOCAL`     | no                                            | API and worker: `true` lets a backup destination (SFTP, S3) be on a loopback address, for local tests only (private network addresses are always allowed; link-local and cloud-metadata ones never); default `false`                  |
| `RR_RESTORE_URL`             | no                                            | API: where the restore program answers (compose: `http://restore:3000`). Unset, Configurações › Backup has no **Restaurar backup**                                                                                                    |
| `RR_DEV_RESTORE_PORT`        | no                                            | `pnpm dev` only: the restore program's port (default `3002`); it starts when `RR_BACKUPS_PG_BIN_DIR` is set                                                                                                                           |
| `RR_BACKUPS_PG_BIN_DIR`      | no                                            | worker and restore program: folder with `pg_dump`, `pg_restore` and `psql` for development outside Docker; unset, `/usr/lib/postgresql/<major>/bin` of the database server's major (or the closest newer one), as in the worker image |
| `RR_APP_VERSION`             | no                                            | worker: the release or commit its image was built from, for each backup's `manifest.json`; `install.sh` passes `git describe --always --dirty` to the build. Unset: the root `package.json`'s version                                 |
| `RR_UPLOADS_PER_HOUR`        | no                                            | files one person may upload in an hour (default `60`); past that, uploads answer 429 until the next hour                                                                                                                              |
| `RR_UPLOADS_COMPANY_MAX_MB`  | no                                            | the most the company's attachments may take, in MB (default `20480`, 20 GB); `0` for no limit. Past it, uploads answer 413                                                                                                            |
| `RUNRUNIT_APP_KEY`           | for `pnpm import:runrunit`                    | an admin's Runrun.it App-Key, for the command-line importer and `time:reimport --fetch` only: Configurações › Importar asks for it in its form and never saves it                                                                     |
| `RUNRUNIT_USER_TOKEN`        | for `pnpm import:runrunit`                    | that admin's User-Token, likewise for the command line only                                                                                                                                                                           |
| `RR_RUNRUNIT_DIR`            | no                                            | the Runrun.it import's cache and progress, shared by Configurações › Importar and `pnpm import:runrunit` (default `.data/runrunit`; compose uses the `rr-runrunit` volume)                                                            |
| `RR_LAG_LOG_DIR`             | no                                            | API: where it writes the lag log, a line for each slow moment (unset: off; compose uses the `rr-lag-log` volume). See [When it feels slow](docs/self-hosting.md#when-it-feels-slow)                                                   |
| `RR_QUESTIONS_URL`           | no                                            | API: the questions program that answers Perguntar and holds the search model (unset: the API does both itself; compose sets it). See [Questions run apart](docs/self-hosting.md#questions-run-apart)                                  |
| `REPORT_READER_PASSWORD`     | for `report-reader`                           | the spreadsheet user's password (12+ characters); `REPORT_READER_USER` its name; network access is in pg_hba.conf                                                                                                                     |
| `REPORT_READER_DATABASE_URL` | for custom reports                            | the spreadsheet user's URL; Relatórios › Personalizados runs people's SQL as it ([`docs/reports.md`](docs/reports.md))                                                                                                                |
| `RR_BUILD`                   | no                                            | the web build's name, recorded with browser error reports (a Docker build arg)                                                                                                                                                        |

The [bundled PostgreSQL](#step-by-step-with-the-bundled-postgresql) adds
`COMPOSE_FILE` (both compose files), `RR_DB_ADMIN_PASSWORD`, `RR_DB_MIGRATOR_PASSWORD` and
`RR_DB_APP_PASSWORD` (the database's passwords, used on its first start), and optionally
`RR_COMPOSE_SUBNET` and `RR_DB_ADDRESS` (the Compose network and the database's fixed address on
it, for the spreadsheet tunnel). `install.sh` with Caddy adds `RR_SITE_ADDRESS` (the domain or
the server's IP address) and `RR_CADDY_CONFIG` (`Caddyfile` for a domain,
`Caddyfile.internal-tls` for an address).

The local trial adds `POSTGRES_PASSWORD`, `RR_DOCKER_NODE_ENV`, `RR_TRIAL_BOOTSTRAP` and
`RR_TRIAL_ADMIN_PASSWORD`; remove them for production. Development and tests use
`RR_DEV_POSTGRES_PORT` (the `pnpm dev` PostgreSQL port, default `5437`),
`RR_TEST_POSTGRES_BIN_DIR`, `RR_TEST_PG_CLIENT_BIN_DIR`, `RR_E2E_WEB_PORT` and `RR_E2E_BROWSER_CHANNEL`
([development guide](docs/development.md)). The MCP stdio bridge reads `RR_MCP_API_URL`,
`RR_MCP_APP_KEY` and `RR_MCP_USER_TOKEN` ([MCP guide](docs/mcp.md)).

## Development

You need Node 24 and pnpm 10 (`corepack enable` picks the pinned version). You don't need Docker
or a PostgreSQL install: the first `pnpm dev` downloads PostgreSQL 17 (about 300 MB) and keeps it
in `.data/`.

```powershell
pnpm install
```

```powershell
pnpm dev
```

That starts PostgreSQL on `127.0.0.1:5437`, runs the migrations, and starts the API (`:3000`),
the worker and the web app on **http://localhost:5173**. Ctrl+C stops everything. In a second
terminal, create the company and its first admin (it asks for the password):

```powershell
pnpm dev:seed-admin --company "Example Company" --username admin --name "Admin Name"
```

You don't need a `.env` locally. If you make one from `.env.example`, leave `DATABASE_URL` out,
or `pnpm dev` will use that database instead of its own. The
[development guide](docs/development.md) covers the local database, the test databases, where
things are in the code, and how to add a route or a migration.

### Scripts

| Command                                     | What it does                                                                                                                                                                                               |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                  | local PostgreSQL, migrations, API, worker and web app                                                                                                                                                      |
| `pnpm dev:seed-admin`                       | a company and its first admin in the dev database                                                                                                                                                          |
| `pnpm dev:test-logins`                      | one password for every imported person in the dev database (refuses in production)                                                                                                                         |
| `pnpm import:runrunit`                      | the Runrun.it import into the dev database (`import:task-types`: task types only)                                                                                                                          |
| `pnpm --filter @rr/api time:reimport`       | replaces imported time with Runrun.it's Timesheet lines, on a local copy of production; exports SQL for production ([importing-from-runrunit.md](docs/importing-from-runrunit.md#replacing-imported-time)) |
| `pnpm test`                                 | unit and integration tests (Vitest) on a throwaway PostgreSQL, except the load tests                                                                                                                       |
| `pnpm test:load`                            | the load tests (`*.load.*.test.ts`) alone, after `pnpm test`                                                                                                                                               |
| `pnpm --filter @rr/web e2e`                 | Playwright browser tests (throwaway PostgreSQL, Vite on 5174); `pnpm e2e` in `apps/web`                                                                                                                    |
| `pnpm typecheck`, `pnpm lint`               | `tsc` everywhere; typecheck plus `prettier --check` (`pnpm format` fixes formatting)                                                                                                                       |
| `pnpm smoke`                                | the whole system end to end in separate processes, on a throwaway PostgreSQL                                                                                                                               |
| `pnpm db:check`                             | read-only integrity report of the dev database and files; exits 1 on a problem                                                                                                                             |
| `pnpm db:clean-text`                        | normalizes free text already stored (with events); safe to repeat                                                                                                                                          |
| `pnpm db:fill-rule-descriptions`            | fills descriptions board rules (before 2026-12-10) and chain steps (before 2026-12-14) left out; dry run unless `--apply`                                                                                  |
| `pnpm db:link-imported-chains`              | connects a board's imported reviews (`--board <name or id>`) to their main task's chain; dry run unless `--apply`                                                                                          |
| `pnpm db:merge-people`                      | merges a duplicate person (`--duplicate`, `--into`: username or id) into the one who stays; dry run unless `--apply`                                                                                       |
| `pnpm search:reindex`                       | builds or resumes the search index (`--restart` rebuilds it)                                                                                                                                               |
| `pnpm --filter @rr/worker backup:now`       | asks the running worker for a backup now and waits for it: exit 0 made, 1 failed, 2 backups not set up (no key)                                                                                            |
| `pnpm report-reader`                        | creates or updates the read-only spreadsheet user                                                                                                                                                          |
| `pnpm license:check`                        | checks the licenses of the installed dependencies against the allowed list                                                                                                                                 |
| `pnpm export:public <empty-folder>`         | copies the tracked files, without history, for a public release                                                                                                                                            |
| `pnpm --filter @rr/db migrate`              | brings the database in `DATABASE_URL` up to date                                                                                                                                                           |
| `pnpm --filter @rr/db drizzle-kit generate` | drafts the next migration after a change in `packages/db/src/schema/`                                                                                                                                      |

The root `dev:*`, `import:*`, `db:*` and `search:reindex` scripts work on the `pnpm dev` database.
The `pnpm --filter @rr/api …`, `@rr/worker …` and `@rr/db …` versions use whatever `DATABASE_URL`
says.

### Tests

`pnpm test` starts its own throwaway PostgreSQL 17 through `embedded-postgres` and gives each test
file a fresh database, so it never touches your development data. To run the tests on another
release (installations may use anything from 17 on), point `RR_TEST_POSTGRES_BIN_DIR` at a folder
with that release's `initdb`, `postgres` and `pg_ctl`. The backup round trip
(`apps/api/src/backups/round-trip.test.ts`) and the restore tests (`apps/api/src/restore`,
`apps/worker/src/restore`) also need `pg_dump`, `pg_restore` and `psql`: they look in
`RR_TEST_PG_CLIENT_BIN_DIR`, then `RR_TEST_POSTGRES_BIN_DIR`, and are skipped, saying why, when
neither has them.

`pnpm test:load` runs the timing tests. Run it after `pnpm test`, not at the same time, or the
timings mean nothing. It also builds the web app as production does and checks that what a
board's first visit downloads stays within its budget
(`apps/web/src/first-load.load.regression.test.ts`).

`pnpm e2e` in `apps/web` runs the Playwright tests against their own server and database. On
Windows they use the Edge you already have; elsewhere, install Playwright's Chromium first with
`pnpm --filter @rr/web exec playwright install chromium`.

`pnpm lint` runs the type check and Prettier.

### Project structure

```
apps/api/         Fastify API (/api/v1), live WebSocket, MCP endpoint, search, Runrun.it importer
apps/worker/      outbox worker: notifications, automations, file cleanup, webhooks, search index
apps/web/         React app; e2e/ holds the Playwright tests
apps/mcp/         read-only MCP tools, stdio bridge and shared server factory
packages/db/      Drizzle schema, migrations, visibility rules, report views, test PostgreSQL
packages/shared/  config, ids, zod schemas, permissions, text cleaning: used by all of the above
scripts/          pnpm dev, smoke test, trial setup, license check, public export
vendor/           small MIT compatibility packages (see License)
docs/             guides, the database dictionary, design notes and the spec
```

## Contributing

Contributions are welcome under the MIT license. Please read [CONTRIBUTING.md](CONTRIBUTING.md)
and the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems privately as
[SECURITY.md](SECURITY.md) describes, not in a public issue.
The working rules you are most likely to run into:

- Write the failing test first. Every bug fix comes with a test that reproduces the bug.
- Before opening a pull request, run the tests for the area you changed, plus `pnpm typecheck`
  and `pnpm lint`. The full suites run on the main branch after merging.
- Every change to domain data goes through a command (`executeCommand`) that writes its `events`
  row in the same transaction. `events` rows are never updated or deleted.
- Visibility rules live only in `packages/db/src/visibility.ts`, and anything the caller can't see
  returns 404.
- Keep the database readable: full English snake_case names, the unit in duration names
  (`…_minutes`), and words instead of codes. If people would report on what you changed, update
  its `report_*` view in a migration and its entry in [`docs/database.md`](docs/database.md).
- A new database is built by one baseline, `packages/db/migrations/0000_baseline.sql`, which
  creates every table right the first time. Until a release ships a migration, change what it
  created by editing it, not with another migration; databases made before the 2026-12-04 squash
  finish the retired chain on their own ([migrations](docs/development.md#migrations)).
- Write code someone else can follow: full-word names, one job per function and per file, and
  comments that say why. Follow the patterns already there. UI text goes through i18next, in
  pt-BR first.
- ESM with `.js` import extensions, exact dependency versions, Prettier.
- Temporary folders go through `@rr/db/temp-dirs`, never `mkdtemp` by hand.
- Use made-up data in tests, fixtures and issues: no real company data, credentials or personal
  details.
- If you change setup, scripts, environment variables or the project layout, update this README
  in the same pull request.

## License

Axion Flow is under the [MIT license](LICENSE). Third-party packages keep their own licenses. We
accept new dependencies that are well maintained and under MIT, Apache-2.0, BSD, ISC or CC0-1.0,
but not GPL/AGPL or source-available licenses.

`pnpm license:check` reads the license of every installed package, including dual-license choices
and combined requirements, and fails on anything missing or not on the list in
`scripts/check-licenses.ts`. Run it after changing dependencies. A few things in the build are
there on purpose:

- `.pnpmfile.cjs` leaves out Vite's optional Lightning CSS engine, which the app doesn't use. Keep
  it enabled. The `pnpm.overrides` in `package.json` likewise drop TanStack's bot detector, which
  only server-side rendering needs.
- `vendor/` holds five small MIT packages of our own. Three adapt JSZip's raw compression,
  Fastify's static file listing and exceljs's archive file listing (`vendor/archive-file-glob`,
  instead of glob 7) to fflate and fast-glob. `vendor/text-only-sharp` stands in for the image
  library the search runtime imports but never uses, and refuses to process images.
  `vendor/sha512-lowlevel` replaces tweetnacl (Unlicense) under bcrypt-pbkdf, ssh2's dependency,
  with the one SHA-512 call it uses, done by `node:crypto`. Docker builds include them and the
  install hook. Upstream code and license files are not relabeled.
- The IBM Plex fonts (`@fontsource/ibm-plex-sans` and `-condensed`) are under the SIL Open Font
  License, allowed for these two packages only. The web app serves the font files itself, with the
  license text at `/licenses/ibm-plex-fonts.txt`.
- The build uses maintained Vite 7 / Vitest 4 patch lines with SWC, PostCSS and esbuild.

The public copy of the repository is made with `pnpm export:public <empty-folder>`, which copies
the tracked files without history and leaves out what
[`docs/public-export.md`](docs/public-export.md) lists.

## Documentation

| Read this                                                        | For                                                                                                 |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [Features in detail](docs/features.md)                           | each feature, screen by screen, and its rules                                                       |
| [Self-hosting](docs/self-hosting.md)                             | the full production install, HTTPS, backups, upgrades, checklist                                    |
| [PostgreSQL deployment](docs/deployment.md)                      | database roles and grants, TLS, restore tests, meaning search setup                                 |
| [Database for spreadsheets](docs/database.md)                    | the `report_*` views, column by column, with example queries (pt-BR)                                |
| [Search and Perguntar](docs/history-search.md)                   | how questions are answered, the local model, reindexing                                             |
| [Integrations](docs/integrations.md)                             | API reference, API credentials, bot accounts, webhooks                                              |
| [MCP](docs/mcp.md)                                               | connecting Claude Code or Codex to the read-only tools                                              |
| [Importing from Runrun.it](docs/importing-from-runrunit.md)      | the import in Configurações › Importar, and the command-line importer on a dev checkout or a server |
| [Development](docs/development.md)                               | local database, tests, code map, adding routes and migrations                                       |
| [Live updates](docs/live-updates.md), [Reports](docs/reports.md) | how screens stay current; the time reports                                                          |
