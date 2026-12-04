# Importing from Runrun.it

Axion Flow can bring an existing [Runrun.it](https://runrun.it/) account over through Runrun.it's
own API, using an administrator's App-Key and User-Token. It reads only: GET requests, one at a
time with half a second between them (near Runrun.it's limit of 100 a minute), and it stops at
the first 429 (rate limit) answer; run it again to continue.

## What it imports

- People, teams, clients, projects, task types, boards, tasks, descriptions and comments.
- Imported tasks keep their Runrun.it number and their original dates. Missing dates and authors
  stay explicitly unknown; the import's own run time is never used as a delivery date.
- Not imported yet: time worked, estimates, tags, followers, checklists, attachment files,
  subtasks, board permissions. Projects shared with "selected users" need those users chosen
  again in the project's **Visibilidade**.
- Imported people have no password. An admin sets them in **Configurações › Usuários**.

## How it behaves

- **Safe to repeat and resumable**: everything is matched by its Runrun.it id, progress is saved
  after every page, and answers are cached (`.data/runrunit/` by default, `RR_RUNRUNIT_DIR` to
  change it). `--refresh` asks Runrun.it again instead of using the cache.
- **Slow for the per-task parts** (about two requests per task). Fill the screens first, then the
  rest: `--only=users,teams,clients,projects,task-types,boards,tasks`, then
  `--only=task-details,comments`. `--boards="Sprint 12..20"` imports only those boards, complete.
- The importer tests use synthetic fixtures and never contact Runrun.it.

## On a development checkout

Put an admin's `RUNRUNIT_APP_KEY` and `RUNRUNIT_USER_TOKEN` in `.env` (never commit them), create
the first admin (`pnpm dev:seed-admin`), then:

```powershell
pnpm import:runrunit
```

Options go after `--`, for example `pnpm import:runrunit -- --only=tasks`.
`pnpm import:task-types` imports the task types alone. On a development database only,
`pnpm dev:test-logins` gives every imported person one password (it asks for it; it refuses in
production). Their usernames come from their names.

## On a server

Add `RUNRUNIT_APP_KEY` and `RUNRUNIT_USER_TOKEN` to `.env`, then run the importer in a container
that keeps its cache and progress in a named volume, so a stopped run resumes where it stopped:

```bash
docker compose run --rm -e RUNRUNIT_APP_KEY -e RUNRUNIT_USER_TOKEN \
  -e RR_RUNRUNIT_DIR=/var/lib/rr/runrunit -v rr-runrunit:/var/lib/rr/runrunit \
  api node --import tsx src/importer/import-runrunit.ts
```

The same options apply (`--only=…`, `--boards=…`). Take the two tokens out of `.env` when the
import is done.

After importing a long history, build the search index once with `pnpm search:reindex`
([history-search.md](history-search.md)).

## The Runrun.it-compatible API

The path `/api/v1.0` is reserved for a future layer that answers like Runrun.it's API, so
integrations written for Runrun.it would only change their base URL. It is **not built yet**: no
route is served there today. The native API is `/api/v1`.
