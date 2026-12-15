# Importing from Runrun.it

Axion Flow can bring an existing [Runrun.it](https://runrun.it/) account over through Runrun.it's
own API, using an administrator's App-Key and User-Token. It reads only: GET requests, one at a
time with 0.8 seconds between them (under Runrun.it's limit of 100 a minute), and it stops at
the first 429 (rate limit) answer; run it again to continue.

## What it imports

- People, teams, clients, projects, task types, boards, tasks, time worked, tags, descriptions,
  comments, attachments and the images inside descriptions.
- **Time worked** (`time-worked`) is Runrun.it's total per task, in seconds, so a task shows the
  same hours in both. Each assignee gets their own number as one "Importado do Runrun.it" entry;
  what their numbers leave out of the task's total goes to the first assignee. A task with
  nobody assigned gets no time. The entry is dated on the task's close day (or start, or creation
  day): Runrun.it does not say which days were worked. It reads the GET /tasks pages already
  saved, and an entry once written is left as it is by later runs.
- **Tags** (`tags`) go on each imported task with their Runrun.it colours, from the same saved
  GET /tasks pages. A tag is matched by name, ignoring accents and capitals, so a name the
  company already has is that tag; the first spelling met creates it. Tags are only added: a
  tag already on a task, put there by a person or a past run, stays.
- **Importada**: every task that came from Runrun.it gets the tag "Importada", so imported tasks
  can be told apart and filtered. The tasks step puts it on each task it creates; the Tags step
  puts it on every imported task it reads, with Runrun.it tags or without, so running Tags again
  (`--only=tags`, or only **Tags** in the app) gives it to tasks imported before it existed. A
  tag the company already has named "Importada" (ignoring accents and capitals) is the one used.
  Like the other tags it is only added: a person may take it off a task, and only a Tags run
  puts it back.
- Imported tasks keep their Runrun.it number and their original dates. Missing dates and authors
  stay explicitly unknown; the import's own run time is never used as a delivery date.
- **Anexos** (`attachments`) and **Imagens das descrições** (`description-images`): see
  [Attachments](#attachments).
- Not imported yet: followers, checklists, subtasks, board permissions. Projects shared with "selected users" need those users chosen
  again in the project's **Visibilidade**.
- Imported people come without a password. In the app, an initial password can be given to them
  with the import (below); otherwise an admin sets them in **Configurações › Usuários**.

## In the app

An administrator opens **Configurações › Importar › Runrun.it**:

1. Types a Runrun.it administrator's **App Key** and **Token do usuário**. They are used for this
   run only, held in the server's memory, and never saved, logged or shown again.
2. Chooses what to import (everything at first). Switching a stage on also switches on what it
   needs, unless an earlier run imported it: teams need people, projects need clients, tasks need
   people, projects, task types and boards; descriptions, comments and files need tasks.
3. Chooses **Todos os quadros**, or **Só alguns quadros** named like `--boards` below.
4. Optionally types a **Senha inicial** (at least 8 characters; only with Pessoas on). Every
   imported person who has no password yet gets it, and must choose their own at their first
   sign-in; people who already have a password keep theirs. Like the credentials, it is held for
   this run only and never saved or logged; each password given is recorded as a password reset by
   the administrator who started the import, and the finished run says how many got it.
5. Presses **Importar** (on the right, with what it will bring). The credentials are checked first with one small request; wrong ones are
   said at once, and nothing starts.

The import then runs in the API process, one at a time on the server, and the right column shows the
stage, the tasks done, the requests made and the time left, with **Parar**. A 429 from Runrun.it,
Parar, or a server restart stops it; **Importar** again (after typing the credentials again, after
a restart) continues where it stopped. The answers and progress are in `RR_RUNRUNIT_DIR`, the same
folder as the command line's, so a run started one way continues the other.

On a server, keep `RR_RUNRUNIT_DIR` on a volume (as the command below does) so the cache and
progress outlive a container that is recreated.

## How it behaves

- **Safe to repeat and resumable**: everything is matched by its Runrun.it id, progress is saved
  after every page, and answers are cached (`.data/runrunit/` by default, `RR_RUNRUNIT_DIR` to
  change it). `--refresh` asks Runrun.it again instead of using the cache.
- **Slow for the per-task parts** (about two requests per task). Fill the screens first, then the
  rest: `--only=users,teams,clients,projects,task-types,boards,tasks,time-worked,tags`, then
  `--only=task-details,comments`. `--boards="Sprint 12..20"` imports only those boards, complete.
- A task deleted in Runrun.it since it was listed (it answers 404 or 403) is skipped, not an error.
- The importer tests use synthetic fixtures and never contact Runrun.it.

## Attachments

Two stages bring files in. Both run after the tasks and comments, and may be run on their own.

- **Anexos** (`attachments`): the files of tasks and of their comments. The saved GET /tasks pages say
  how many files each task has, so only tasks with some are asked about: two requests a task, then
  one per file. A task that got its first file after its page was saved is only found with
  `--refresh`. A file sent with a comment goes on that comment when the comment was imported, and
  otherwise on the task.
- **Imagens das descrições** (`description-images`): Runrun.it counts these apart, and the Descrições
  stage leaves them out, since a description here only shows files kept here. Each comes in as a file
  of its task and goes back to its place in the text. A description changed here
  since the import, even by an image alone, is not touched: its images are only among the task's
  files. It reads the saved descriptions; where there
  are none, it asks for one per imported task.

What holds for both:

- **Name, type, size, author and date** are Runrun.it's. An author who left comes in as a former
  person.
- **The limits of an upload apply**: 10 MB for images, 5 MB for text and data files, 25 MB for
  others.
- **Left out, and said so**: Android installers (`.apk`: builds, usually most of the space), files over
  the limit, empty files, files kept in another service such as Google Drive, files Runrun.it names
  no author for, files it no longer has or sends incomplete, and the files of tasks that are not here
  or that Runrun.it no longer shows. Every run that leaves something out, in the app too, lists it
  in a `files-left-out-….csv` of its own in `RR_RUNRUNIT_DIR`. It names the company's files: keep it
  private.
- **Safe to repeat**: a file is matched by its Runrun.it document id. A stopped run continues where it
  stopped, and keeps no half file. If the process is killed outright, `pnpm db:check` names any
  file left without a row. A finished stage run again brings back a file deleted here meanwhile.
- **Quiet**: no notification and no rule, and no webhook for the files. A webhook that asks for
  `task.imported` gets one for each description an image goes back to. Each file is in the task's
  Registro, and the task keeps its "updated" date.
- **Space**: the run stops, keeping what came in, when the next file would go over
  `RR_UPLOADS_COMPANY_MAX_MB`, or leave the disk of the files folder with less free than a backup
  needs: twice the company's files, and 4 GB more. Every
  backup kept on the server holds a copy of every file: with 14 backups kept on the same disk, 1 GB
  of files takes about 15 GB. Lower **Manter os últimos** in Configurações › Backup first if needed.
- The files come from Runrun.it's cloud storage through links it signs for an hour. The App-Key and
  User-Token are never sent there.

Count first. A dry run asks only for the files' metadata, downloads and imports nothing, says how
many files and MB would come and what stays out, and writes the same list. The real run then reuses
its answers:

```powershell
pnpm import:runrunit -- --only=attachments,description-images --dry-run
```

```powershell
pnpm import:runrunit -- --only=attachments,description-images
```

On an installation people already work in, run these two stages and no other: the other stages bring
Runrun.it's version of a task over what was changed here. In the app, once tasks were imported, the
form opens with only these two switched on.

## From the command line

The command line does the same, for those who prefer a terminal or script it.

### On a development checkout

Put an admin's `RUNRUNIT_APP_KEY` and `RUNRUNIT_USER_TOKEN` in `.env` (never commit them), create
the first admin (`pnpm dev:seed-admin`), then:

```powershell
pnpm import:runrunit
```

Options go after `--`, for example `pnpm import:runrunit -- --only=tasks`.
`pnpm import:task-types` imports the task types alone. On a development database only,
`pnpm dev:test-logins` gives every imported person one password (it asks for it; it refuses in
production). Their usernames come from their names.

### On a server

Add `RUNRUNIT_APP_KEY` and `RUNRUNIT_USER_TOKEN` to `.env`, then run the importer in a container
that keeps its cache and progress in a named volume, so a stopped run resumes where it stopped:

```bash
docker compose run --rm -e RUNRUNIT_APP_KEY -e RUNRUNIT_USER_TOKEN \
  -e RR_RUNRUNIT_DIR=/var/lib/rr/runrunit -v rr-runrunit:/var/lib/rr/runrunit \
  api node --import tsx src/importer/import-runrunit.ts
```

The same options apply (`--only=…`, `--boards=…`, `--dry-run`). Take the two tokens out of `.env` when the
import is done.

After importing a long history, build the search index once with `pnpm search:reindex`
([history-search.md](history-search.md)).

## Replacing imported time

The first import only had each task's Runrun.it total per person, so it dated all of a task's time
on the day the task closed (or started, or was created), and gave the time of people deactivated
in Runrun.it to the task's first assignee. `time:reimport` replaces that imported time with the
lines of Runrun.it's own "Timesheet por cliente": per person, task, day and stage, the seconds its
timer counted and those typed by hand. It never touches time registered in Axion Flow (timer or
typed), running timers, tasks, assignments or people.

- **Source.** Runrun.it's day report (`GET /reports/time_worked`, grouped by person, task, day,
  stage and team), one request per month. Grouped this way it gives exactly the lines of
  Runrun.it's Timesheet export (checked against a real export: every line, to the second). Each
  line comes in as one entry for its timer seconds (note "Runrun.it: tempo automático") and one
  for its typed seconds, on the line's stage; lines that differ only by team are added up, since
  entries have no team. Hours per person, task, day and stage therefore equal Runrun.it's, and so
  do Horas por projeto and the Timesheet built from them. Clock times of timer periods are not
  imported: Runrun.it's reports do not show them either.
- **Scope.** Every task with Runrun.it time, or an imported entry, dated on or after `--from`
  (default 2026-01-01) is replaced whole, its older days included; other tasks are left as they
  are. Nothing after 2026-12-07 comes in: from 2026-12-08 Axion Flow is the record.
- **People** match by their Runrun.it id (former people included). Nobody is created: the dry
  run lists anyone it cannot match, and `--apply` refuses until each is mapped in a CSV
  (`runrunit_id,username`) given with `--people=<file>`.
- **History.** Each removal is a `time_entry.deleted` (with `source: imported` and all the entry
  was) and each addition a `time_entry.added`. The task log says
  imported time was replaced. The Timesheet's "Horas registradas automaticamente?" says Sim for
  Runrun.it's timer time and Não for its typed time.

### How to run it

It runs on a local copy of production, never on the server. Production only receives the SQL
it writes at the end. Every step can be repeated and continues where it stopped.

1. Restore a fresh production backup into a local PostgreSQL database (not the dev database), and
   point `DATABASE_URL` at it. Set `RR_RUNRUNIT_DIR` to a folder outside the repository (or the
   ignored `.data/runrunit` of the checkout that ran the import): the saved answers are real data.
   Put the Runrun.it keys in the environment for the fetch only.
2. Ask Runrun.it, saving the answers in `RR_RUNRUNIT_DIR` (one request per month of history, one
   at a time, stops at the first 429; run it again to continue, with `--pause=1500` or more
   between requests if Runrun.it keeps answering 429):

   ```powershell
   pnpm --filter @rr/api time:reimport -- --fetch
   ```

3. Dry run: changes nothing, writes the report to a folder outside the repository (it names
   people): `report.md`, hours per person and month now, after and in Runrun.it (`people.csv`,
   `months.csv`), every line not written as Runrun.it has it (`findings.csv`), tasks left with no
   imported time (`emptied-tasks.csv`) and time registered in Axion Flow on days up to
   2026-12-07, which stays as it is (`native-before-cutoff.csv`).

   ```powershell
   pnpm --filter @rr/api time:reimport -- --dry-run --out=C:\time-reimport
   ```

4. Apply on the local copy (`--people=<csv>` if the dry run listed unmatched people), then check
   against Runrun.it and, optionally, the owner's "Timesheet por cliente" exports:

   ```powershell
   pnpm --filter @rr/api time:reimport -- --apply --out=C:\time-reimport
   ```

   ```powershell
   pnpm --filter @rr/api time:reimport -- --check --out=C:\time-reimport --reference=C:\exports\timesheet.xlsx
   ```

   Then compare Horas por projeto and Timesheet on the local copy with Runrun.it for the same
   periods.

5. Export the SQL for production: `changes.sql`, `undo.sql` and `summary.md`.

   ```powershell
   pnpm --filter @rr/api time:reimport -- --export --out=C:\time-reimport
   ```

6. On production, after deploying the release that has `time:reimport` (it reads the new events)
   and taking a backup, apply it as the database owner with the app running: the app does not
   go down for it. It is one transaction behind a guard: if production's imported entries are
   not exactly the backup's (a task deleted since is allowed), it refuses and changes nothing.
   Entries of tasks deleted since are skipped. Its history events are written as already
   delivered, so the worker sends no notification or webhook; at commit the API's live feed
   passes them on and open pages refresh the hours. Meanwhile only an edit to an imported entry
   waits for it to end. Rehearsed on a restored copy with the API up (11 155 events, about 80 s):
   requests stayed under 200 ms, without errors.

   ```bash
   docker compose exec -T --user postgres db psql --dbname=rr -v ON_ERROR_STOP=1 < changes.sql
   ```

   `undo.sql`, applied the same way, puts the old imported entries back and removes the new ones,
   with history events of its own. Each file runs once (its events have fixed ids): to apply again
   after `undo.sql`, export again from a fresh backup.

   An `--apply` that stopped halfway must be run again until it ends before `--export`, which
   refuses an unfinished run. If `--fetch` stopped, the dry run and `--apply` refuse until it
   ends (a month's report is missing).

## The Runrun.it-compatible API

The path `/api/v1.0` is reserved for a future layer that answers like Runrun.it's API, so
integrations written for Runrun.it would only change their base URL. It is **not built yet**: no
route is served there today. The native API is `/api/v1`.
