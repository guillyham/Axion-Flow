// `pnpm time:reimport --export` (design: time reimport, section 8): what the run changed on the
// local copy of production, as SQL files for production itself. No code of ours runs there.
//
// changes.sql, one transaction: a guard first (production's imported entries must be exactly the
// ones the backup had; one whose task was deleted since may be missing), then the run's removals
// by id, its additions and its events, marked delivered so the worker sends no notification or
// webhook for them. The API's live feed reads every new event whatever its delivery, so the API
// is stopped while the file runs (summary.md): started again, it begins after them. Time
// registered on production since the backup is never named, so it cannot change. undo.sql
// reverses it the same way, with events of its own: the events table is never edited.
// Rows are written to the files as they are read, so memory stays small however many there are.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { events, timeEntries, type Db } from '@rr/db';
import { eventPayloads, newId } from '@rr/shared';
import { and, asc, eq, gt, gte, inArray } from 'drizzle-orm';
import { BEFORE_FILE, RUN_FILE, type RunSettings } from './run-reimport.js';

export type ExportOptions = { db: Db; companyId: string; outDir: string; now(): Date };

/** An imported entry with every column, as before.jsonl keeps it (dates as ISO text). */
type EntryRow = {
  id: string;
  companyId: string;
  taskId: string;
  userId: string;
  source: string;
  startedAt: string | null;
  endedAt: string | null;
  workedOn: string;
  durationSeconds: number;
  stageId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};

type EventRow = {
  id: string;
  companyId: string;
  type: string;
  entityType: string;
  entityId: string;
  actorType: string;
  actorId: string;
  causationId: string | null;
  automationId: string | null;
  payload: unknown;
  occurredAt: string | null;
};

const PAGE = 5000;
/** Rows per INSERT … VALUES statement. */
const CHUNK = 1000;

/** A SQL literal. Strings follow standard_conforming_strings (on since PostgreSQL 9.1). */
function literal(value: string | number | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

const iso = (value: Date | string | null) =>
  value === null ? null : new Date(value).toISOString();

function entryValues(row: EntryRow): string {
  return `(${[
    row.id,
    row.companyId,
    row.taskId,
    row.userId,
    row.source,
    iso(row.startedAt),
    iso(row.endedAt),
    row.workedOn,
    row.durationSeconds,
    row.stageId,
    row.note,
    iso(row.createdAt),
    iso(row.updatedAt),
  ]
    .map(literal)
    .join(', ')})`;
}

function eventValues(row: EventRow): string {
  const values = [
    row.id,
    row.companyId,
    row.type,
    row.entityType,
    row.entityId,
    row.actorType,
    row.actorId,
    row.causationId,
    row.automationId,
  ]
    .map(literal)
    .join(', ');
  return `(${values}, ${literal(JSON.stringify(row.payload))}::json, ${literal(row.occurredAt)})`;
}

const expectedValues = (row: EntryRow) =>
  `(${literal(row.id)}, ${literal(row.taskId)}, ${row.durationSeconds})`;

/** Appends SQL to a file a little at a time, so no file is ever built whole in memory. */
function sqlWriter(file: string) {
  let pending: string[] = [];
  return {
    async line(text: string) {
      pending.push(text);
      if (pending.length >= CHUNK) await this.flush();
    },
    async rows(table: string, values: string[]) {
      for (let start = 0; start < values.length; start += CHUNK) {
        await this.line(
          `INSERT INTO ${table} VALUES\n${values.slice(start, start + CHUNK).join(',\n')};`,
        );
      }
    },
    async flush() {
      if (pending.length > 0) await appendFile(file, pending.join('\n') + '\n');
      pending = [];
    },
  };
}

/** Rows for one table, written CHUNK at a time as they come. */
function chunked(writer: ReturnType<typeof sqlWriter>, table: string) {
  let rows: string[] = [];
  return {
    async add(values: string) {
      rows.push(values);
      if (rows.length >= CHUNK) await this.done();
    },
    async done() {
      await writer.rows(table, rows);
      rows = [];
    },
  };
}

const TEMP_TABLES = `CREATE TEMP TABLE reimport_expected (id text PRIMARY KEY, task_id text NOT NULL, duration_seconds integer NOT NULL) ON COMMIT DROP;
CREATE TEMP TABLE reimport_remove (id text PRIMARY KEY) ON COMMIT DROP;
CREATE TEMP TABLE reimport_removed (id text PRIMARY KEY) ON COMMIT DROP;
CREATE TEMP TABLE reimport_entries (id text, company_id text, task_id text, user_id text, source text, started_at timestamptz, ended_at timestamptz, worked_on date, duration_seconds integer, stage_id text, note text, created_at timestamptz, updated_at timestamptz) ON COMMIT DROP;
CREATE TEMP TABLE reimport_events (id text, company_id text, type text, entity_type text, entity_id text, actor_type text, actor_id text, causation_id text, automation_id text, payload json, occurred_at timestamptz) ON COMMIT DROP;`;

/** The guard, the writes and the counts, once the temporary tables are filled. */
function applyStatements(companyId: string): string {
  const company = literal(companyId);
  return `DO $$
DECLARE
  unexpected integer;
  changed integer;
  missing integer;
BEGIN
  SELECT count(*) INTO unexpected FROM time_entries t
    WHERE t.company_id = ${company} AND t.source = 'imported'
      AND NOT EXISTS (SELECT 1 FROM reimport_expected e WHERE e.id = t.id);
  SELECT count(*) INTO changed FROM time_entries t JOIN reimport_expected e ON e.id = t.id
    WHERE t.source <> 'imported' OR t.task_id <> e.task_id OR t.duration_seconds <> e.duration_seconds;
  SELECT count(*) INTO missing FROM reimport_expected e
    WHERE NOT EXISTS (SELECT 1 FROM time_entries t WHERE t.id = e.id)
      AND EXISTS (SELECT 1 FROM tasks k WHERE k.id = e.task_id);
  IF unexpected + changed + missing > 0 THEN
    RAISE EXCEPTION 'Imported time here is not what this file expects (% unexpected, % changed, % missing): nothing was changed', unexpected, changed, missing;
  END IF;
END $$;
WITH gone AS (
  DELETE FROM time_entries t USING reimport_remove r
  WHERE t.id = r.id AND t.source = 'imported' AND t.company_id = ${company}
  RETURNING t.id
)
INSERT INTO reimport_removed SELECT id FROM gone;
INSERT INTO time_entries (id, company_id, task_id, user_id, source, started_at, ended_at, worked_on, duration_seconds, stage_id, note, created_at, updated_at)
  SELECT n.id, n.company_id, n.task_id, n.user_id, n.source::time_entries_source, n.started_at, n.ended_at, n.worked_on, n.duration_seconds,
    CASE WHEN EXISTS (SELECT 1 FROM board_stages s WHERE s.id = n.stage_id) THEN n.stage_id END,
    n.note, n.created_at, n.updated_at
  FROM reimport_entries n
  WHERE EXISTS (SELECT 1 FROM tasks k WHERE k.id = n.task_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = n.user_id);
INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id, causation_id, automation_id, payload, occurred_at, dispatched_at)
  SELECT v.id, v.company_id, v.type, v.entity_type, v.entity_id, v.actor_type, v.actor_id, v.causation_id, v.automation_id, v.payload,
    coalesce(v.occurred_at, now()), coalesce(v.occurred_at, now())
  FROM reimport_events v
  WHERE (v.type = 'time_entry.added' AND EXISTS (SELECT 1 FROM time_entries t WHERE t.id = v.entity_id))
     OR (v.type = 'time_entry.deleted' AND EXISTS (SELECT 1 FROM reimport_removed d WHERE d.id = v.entity_id));
DO $$
BEGIN
  RAISE NOTICE 'Imported entries removed: %, added: % of %, events: %',
    (SELECT count(*) FROM reimport_removed),
    (SELECT count(*) FROM reimport_entries n WHERE EXISTS (SELECT 1 FROM time_entries t WHERE t.id = n.id)),
    (SELECT count(*) FROM reimport_entries),
    (SELECT count(*) FROM events e WHERE EXISTS (SELECT 1 FROM reimport_events v WHERE v.id = e.id));
END $$;
COMMIT;`;
}

async function readSettings(outDir: string): Promise<RunSettings & { startedAt: string }> {
  const file = join(outDir, RUN_FILE);
  const settings = existsSync(file)
    ? (JSON.parse(await readFile(file, 'utf8')) as RunSettings)
    : null;
  if (!settings?.startedAt || !settings.finishedAt || !existsSync(join(outDir, BEFORE_FILE))) {
    throw new Error(`${outDir} has no finished run: run --apply until it ends first`);
  }
  return { ...settings, startedAt: settings.startedAt };
}

async function readBefore(outDir: string): Promise<EntryRow[]> {
  const text = await readFile(join(outDir, BEFORE_FILE), 'utf8');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as EntryRow);
}

/** The company's imported entries now, page by page. */
async function* importedNow(db: Db, companyId: string): AsyncIterable<EntryRow> {
  let after = '';
  for (;;) {
    const page = await db
      .select()
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.companyId, companyId),
          eq(timeEntries.source, 'imported'),
          gt(timeEntries.id, after),
        ),
      )
      .orderBy(asc(timeEntries.id))
      .limit(PAGE);
    if (page.length === 0) return;
    for (const row of page) {
      yield {
        ...row,
        startedAt: iso(row.startedAt),
        endedAt: iso(row.endedAt),
        createdAt: iso(row.createdAt)!,
        updatedAt: iso(row.updatedAt)!,
      };
    }
    after = page.at(-1)!.id;
  }
}

/** The run's own events: the importer's removals and additions of time since it started. */
async function* runEvents(db: Db, companyId: string, startedAt: string): AsyncIterable<EventRow> {
  let afterSeq = 0;
  for (;;) {
    const page = await db
      .select()
      .from(events)
      .where(
        and(
          eq(events.companyId, companyId),
          eq(events.actorType, 'importer'),
          inArray(events.type, ['time_entry.added', 'time_entry.deleted']),
          gte(events.occurredAt, new Date(startedAt)),
          gt(events.seq, afterSeq),
        ),
      )
      .orderBy(asc(events.seq))
      .limit(PAGE);
    if (page.length === 0) return;
    for (const row of page) yield { ...row, occurredAt: iso(row.occurredAt) };
    afterSeq = page.at(-1)!.seq;
  }
}

/** A history event of the undo, checked against the catalogue like every event. */
function undoEvent(
  companyId: string,
  type: 'time_entry.added' | 'time_entry.deleted',
  entryId: string,
  payload: unknown,
): EventRow {
  eventPayloads[type].parse(payload);
  return {
    id: newId(),
    companyId,
    type,
    entityType: 'time_entry',
    entityId: entryId,
    actorType: 'importer',
    actorId: 'importer',
    causationId: null,
    automationId: null,
    payload,
    occurredAt: null,
  };
}

function addedPayload(row: EntryRow) {
  return {
    after: {
      taskId: row.taskId,
      userId: row.userId,
      source: 'imported',
      workedOn: row.workedOn,
      durationSeconds: row.durationSeconds,
      note: row.note,
      stageId: row.stageId,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
    },
  };
}

function deletedPayload(row: EntryRow) {
  return {
    taskId: row.taskId,
    userId: row.userId,
    source: 'imported',
    before: {
      workedOn: row.workedOn,
      durationSeconds: row.durationSeconds,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      stageId: row.stageId,
      note: row.note,
    },
  };
}

async function startSqlFile(file: string, title: string): Promise<ReturnType<typeof sqlWriter>> {
  await writeFile(
    file,
    `-- ${title}\n-- Run with psql -v ON_ERROR_STOP=1 as the database owner; it is one transaction.\nBEGIN;\nSET client_encoding = 'UTF8';\n${TEMP_TABLES}\n`,
  );
  return sqlWriter(file);
}

function appCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'the release that has pnpm time:reimport';
  }
}

/** Writes changes.sql, undo.sql and summary.md to the run's folder. */
export async function exportChanges(options: ExportOptions) {
  const { db, companyId, outDir } = options;
  const settings = await readSettings(outDir);
  const before = await readBefore(outDir);
  const beforeIds = new Set(before.map((row) => row.id));
  const changesFile = join(outDir, 'changes.sql');
  const undoFile = join(outDir, 'undo.sql');
  const changes = await startSqlFile(
    changesFile,
    `Replacing imported time from ${settings.from} (pnpm time:reimport)`,
  );
  const undo = await startSqlFile(
    undoFile,
    `Undoing changes.sql of the time replacement from ${settings.from}`,
  );

  await changes.rows('reimport_expected', before.map(expectedValues));
  const toUndo = {
    expected: chunked(undo, 'reimport_expected'),
    remove: chunked(undo, 'reimport_remove'),
    events: chunked(undo, 'reimport_events'),
  };
  const toAdd = chunked(changes, 'reimport_entries');
  const nowIds = new Set<string>();
  let added = 0;
  for await (const row of importedNow(db, companyId)) {
    nowIds.add(row.id);
    await toUndo.expected.add(expectedValues(row));
    if (beforeIds.has(row.id)) continue;
    added += 1;
    await toAdd.add(entryValues(row));
    await toUndo.remove.add(`(${literal(row.id)})`);
    await toUndo.events.add(
      eventValues(undoEvent(companyId, 'time_entry.deleted', row.id, deletedPayload(row))),
    );
  }
  await toAdd.done();
  await toUndo.expected.done();
  await toUndo.remove.done();
  const removed = before.filter((row) => !nowIds.has(row.id));
  await changes.rows(
    'reimport_remove',
    removed.map((row) => `(${literal(row.id)})`),
  );
  await undo.rows('reimport_entries', removed.map(entryValues));
  for (const row of removed) {
    await toUndo.events.add(
      eventValues(undoEvent(companyId, 'time_entry.added', row.id, addedPayload(row))),
    );
  }
  await toUndo.events.done();

  let eventCount = 0;
  const runEventRows = chunked(changes, 'reimport_events');
  for await (const event of runEvents(db, companyId, settings.startedAt)) {
    await runEventRows.add(eventValues(event));
    eventCount += 1;
  }
  await runEventRows.done();

  await changes.line(applyStatements(companyId));
  await undo.line(applyStatements(companyId));
  await changes.flush();
  await undo.flush();
  const bytes = (await stat(changesFile)).size;
  await writeSummary(outDir, {
    from: settings.from,
    removed: removed.length,
    added,
    events: eventCount,
    bytes,
    now: options.now(),
  });
  return { removed: removed.length, added, events: eventCount, bytes };
}

async function writeSummary(
  outDir: string,
  counts: {
    from: string;
    removed: number;
    added: number;
    events: number;
    bytes: number;
    now: Date;
  },
): Promise<void> {
  const megabytes = (counts.bytes / 1024 / 1024).toFixed(1);
  await writeFile(
    join(outDir, 'summary.md'),
    `# Replacing imported time from ${counts.from}: files for production

Made ${counts.now.toISOString()} from the local copy.

- changes.sql (${megabytes} MB): removes ${counts.removed} imported entries, adds ${counts.added}, and
  writes ${counts.events} history events, already delivered (no notifications or webhooks).
- undo.sql: puts the removed entries back and removes the added ones, with events of its own.

Before applying: the app on production must be at commit ${appCommit()} or later (it reads these
events and shows Sim/Não for imported hours), and a fresh backup must exist.

Apply with the app running (owner, 2026-12-10: the app never goes down for this). It is one
transaction; a guard refuses, changing nothing, if production's imported entries are not the ones
the backup had. People keep working meanwhile: only an edit to an imported entry waits for it to
end. At commit the live feed passes the events on and open pages refresh the hours. Rehearsed on a
restored copy with the API up: requests stayed under 200 ms, without errors.

    docker compose exec -T --user postgres db psql --dbname=rr -v ON_ERROR_STOP=1 < changes.sql

Undo, if needed, the same way:

    docker compose exec -T --user postgres db psql --dbname=rr -v ON_ERROR_STOP=1 < undo.sql

Each file runs once: its events have fixed ids. To apply again after undo.sql, export again from a
fresh backup.
`,
  );
}
