// `pnpm time:reimport --export`: the run on a local copy, carried to "production" as changes.sql,
// and undone with undo.sql. Production here is a second throwaway database cloned from the local
// one before the run, which then lives on (new time registered, a task deleted). Synthetic data.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDb, events, tasks, timeEntries, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { seedCompany, type TestUser } from '../../test/helpers.js';
import { fakeSource } from '../fake-runrunit.js';
import { exportChanges } from './export-sql.js';
import { fetchRunrunitTime } from './fetch-time.js';
import { firstRunrunitDay, importedTaskIdsFrom } from './imported-state.js';
import { runReimport } from './run-reimport.js';
import type { ReportRow, WorkPeriod } from './runrunit-time.js';
import { linkToRunrunit, seedEntry, seedImportedTask } from './test-setup.js';

const FROM = '2026-01-01';
const cache = useTempDir('time-reimport-export-cache');
const out = useTempDir('time-reimport-export-out');

let local: { db: Db; url: string; drop(): Promise<void> };
let production: { db: Db; drop(): Promise<void> };
let admin: TestUser;
const taskIds: string[] = [];

/** Runs `statement` on the server's maintenance database. */
async function onServer(url: string, statement: string): Promise<void> {
  const server = new URL(url);
  server.pathname = '/postgres';
  const db = createDb(server.toString());
  try {
    await db.$client.query(statement);
  } finally {
    await db.$client.end();
  }
}

/** A copy of `url`'s database, as a backup restored elsewhere would be. */
async function cloneOf(url: string): Promise<{ db: Db; drop(): Promise<void> }> {
  const source = new URL(url).pathname.slice(1);
  const name = `${source}_prod`;
  // A template must have no session open: close the local pool's (it reconnects when used).
  await onServer(
    url,
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${source}' AND pid <> pg_backend_pid()`,
  );
  await onServer(url, `CREATE DATABASE "${name}" TEMPLATE "${source}"`);
  const copy = new URL(url);
  copy.pathname = `/${name}`;
  const db = createDb(copy.toString());
  return {
    db,
    async drop() {
      await db.$client.end();
      await onServer(url, `DROP DATABASE "${name}" WITH (FORCE)`);
    },
  };
}

/** Runs a SQL file as psql would: one session, closed afterwards (a failure rolls back). */
async function runSqlFile(db: Db, name: string): Promise<void> {
  const client = await db.$client.connect();
  try {
    await client.query(await readFile(join(out.path, name), 'utf8'));
  } finally {
    client.release(true);
  }
}

function cell(task_id: number, date: string, seconds: number): ReportRow {
  return {
    user_id: 'ana-teste',
    task_id,
    date,
    automatic_time: seconds,
    manual_time: 0,
    time: seconds,
  };
}
function period(id: number, task_id: number, start: string, seconds: number): WorkPeriod {
  return { id, task_id, user_id: 'ana-teste', start, end: start, worked_time: seconds };
}

beforeEach(async () => {
  local = await createTestDb();
  ({ admin } = await seedCompany(local.db));
  await linkToRunrunit(local.db, admin.companyId, 'user', 'ana-teste', admin.id);
  taskIds.length = 0;
  for (const runrunitId of [801, 802]) {
    const taskId = await seedImportedTask(local.db, admin, runrunitId);
    await local.db
      .update(tasks)
      .set({ createdAt: new Date('2026-01-02T12:00:00Z') })
      .where(eq(tasks.id, taskId));
    await seedEntry(local.db, admin.companyId, {
      taskId,
      userId: admin.id,
      source: 'imported',
      workedOn: '2026-06-30',
      durationSeconds: 7777,
    });
    taskIds.push(taskId);
  }
  await seedEntry(local.db, admin.companyId, {
    taskId: taskIds[0]!,
    userId: admin.id,
    source: 'manual',
    workedOn: '2026-05-05',
    durationSeconds: 300,
  });

  // The backup: production is this database as it is now.
  production = await cloneOf(local.url);

  const { source } = await fakeSource(cache.path, {
    timeReport: [
      cell(801, '2026-06-01', 600),
      cell(801, '2026-06-30', 300),
      cell(802, '2026-06-02', 900),
    ],
    workPeriods: [
      period(1, 801, '2026-06-01T10:00:00-03:00', 600),
      period(2, 801, '2026-06-30T10:00:00-03:00', 300),
      period(3, 802, '2026-06-02T10:00:00-03:00', 900),
    ],
  });
  await fetchRunrunitTime(source, {
    firstDay: await firstRunrunitDay(local.db, admin.companyId),
    from: FROM,
    importedTaskIdsFrom: await importedTaskIdsFrom(local.db, admin.companyId, FROM),
    cacheDir: cache.path,
    log: () => {},
  });
  await runReimport({
    db: local.db,
    companyId: admin.companyId,
    cacheDir: cache.path,
    outDir: out.path,
    from: FROM,
    apply: true,
    now: () => new Date('2026-12-11T12:00:00Z'),
    log: () => {},
  });
  await exportChanges({
    db: local.db,
    companyId: admin.companyId,
    outDir: out.path,
    now: () => new Date('2026-12-11T13:00:00Z'),
  });
});

afterEach(async () => {
  await production.drop();
  await local.drop();
});

const imported = (db: Db) =>
  db
    .select({
      id: timeEntries.id,
      taskId: timeEntries.taskId,
      workedOn: timeEntries.workedOn,
      seconds: timeEntries.durationSeconds,
      startedAt: timeEntries.startedAt,
    })
    .from(timeEntries)
    .where(eq(timeEntries.source, 'imported'))
    .orderBy(asc(timeEntries.id));

const native = (db: Db) =>
  db
    .select()
    .from(timeEntries)
    .where(ne(timeEntries.source, 'imported'))
    .orderBy(asc(timeEntries.id));

it('changes.sql brings production to the local result, with its history', async () => {
  await runSqlFile(production.db, 'changes.sql');
  expect(await imported(production.db)).toEqual(await imported(local.db));
  const history = await production.db
    .select()
    .from(events)
    .where(and(eq(events.actorType, 'importer'), eq(events.type, 'time_entry.added')));
  expect(history).toHaveLength(3);
  const undelivered = await production.db.select().from(events).where(isNull(events.dispatchedAt));
  expect(undelivered.filter((event) => event.actorType === 'importer')).toEqual([]);
});

it('time registered on production since the backup is left alone, and a task deleted since is skipped', async () => {
  await seedEntry(production.db, admin.companyId, {
    taskId: taskIds[1]!,
    userId: admin.id,
    source: 'timer',
    workedOn: '2026-12-09',
    durationSeconds: 1200,
    startedAt: new Date('2026-12-09T12:00:00Z'),
    endedAt: new Date('2026-12-09T12:20:00Z'),
  });
  await production.db.delete(tasks).where(eq(tasks.id, taskIds[0]!));
  const nativeBefore = await native(production.db);
  await runSqlFile(production.db, 'changes.sql');
  expect(await native(production.db)).toEqual(nativeBefore);
  const rows = await imported(production.db);
  expect(rows.map((row) => [row.workedOn, row.seconds])).toEqual([['2026-06-02', 900]]);
});

it('a changed imported row makes changes.sql refuse and change nothing', async () => {
  await production.db
    .update(timeEntries)
    .set({ durationSeconds: 1 })
    .where(eq(timeEntries.taskId, taskIds[1]!));
  const before = await imported(production.db);
  await expect(runSqlFile(production.db, 'changes.sql')).rejects.toThrow(/nothing was changed/);
  expect(await imported(production.db)).toEqual(before);
});

it('undo.sql puts the old imported rows back exactly, and history shows it', async () => {
  const before = await imported(production.db);
  await runSqlFile(production.db, 'changes.sql');
  const eventsAfterChanges = (await production.db.select().from(events)).length;
  await runSqlFile(production.db, 'undo.sql');
  expect(await imported(production.db)).toEqual(before);
  expect((await production.db.select().from(events)).length).toBe(eventsAfterChanges + 3 + 2);
});

it('says to stop the API while changes.sql runs, and the files are UTF-8', async () => {
  const summary = await readFile(join(out.path, 'summary.md'), 'utf8');
  expect(summary).toContain('docker compose stop api');
  expect(summary).toContain('docker compose start api');
  for (const name of ['changes.sql', 'undo.sql']) {
    expect(await readFile(join(out.path, name), 'utf8')).toContain("SET client_encoding = 'UTF8';");
  }
});

it('refuses to export a run whose apply did not finish', async () => {
  const file = join(out.path, 'run.json');
  const settings = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  delete settings.finishedAt;
  await writeFile(file, JSON.stringify(settings));
  await expect(
    exportChanges({
      db: local.db,
      companyId: admin.companyId,
      outDir: out.path,
      now: () => new Date(),
    }),
  ).rejects.toThrow(/--apply/);
});
