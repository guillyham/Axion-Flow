// The dry run and the apply of `pnpm time:reimport` on a throwaway database, from answers the fake
// Runrun.it gave: what they report, what they change, and what they refuse. Synthetic data only.
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { events, tasks, timeEntries, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { and, eq, sql } from 'drizzle-orm';
import { seedCompany, type TestUser } from '../../test/helpers.js';
import { fakeSource, type FakeOptions } from '../fake-runrunit.js';
import { fetchRunrunitTime } from './fetch-time.js';
import { firstRunrunitDay, importedTaskIdsFrom } from './imported-state.js';
import { runReimport, type ReimportOptions } from './run-reimport.js';
import type { ReportRow, WorkPeriod } from './runrunit-time.js';
import { linkToRunrunit, seedEntry, seedImportedTask } from './test-setup.js';

let db: Db;
let drop: () => Promise<void>;
let admin: TestUser;
let member: TestUser;
const cache = useTempDir('time-reimport-run-cache');
const out = useTempDir('time-reimport-run-out');
const FROM = '2026-01-01';

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({ admin, member } = await seedCompany(db));
  await linkToRunrunit(db, admin.companyId, 'user', 'ana-teste', admin.id);
  await linkToRunrunit(db, admin.companyId, 'user', 'bia-teste', member.id);
});

afterEach(async () => {
  await drop();
});

/** A task created in Runrun.it on `createdOn`, linked to `runrunitId`. */
async function task(runrunitId: number, createdOn = '2025-01-02') {
  const id = await seedImportedTask(db, admin, runrunitId);
  await db
    .update(tasks)
    .set({ createdAt: new Date(`${createdOn}T12:00:00Z`) })
    .where(eq(tasks.id, id));
  return id;
}

function cell(
  task_id: number,
  date: string,
  automatic_time: number,
  user_id = 'ana-teste',
): ReportRow {
  return { user_id, task_id, date, automatic_time, manual_time: 0, time: automatic_time };
}

let periodId = 0;
function period(
  task_id: number,
  start: string,
  worked_time: number,
  user_id = 'ana-teste',
): WorkPeriod {
  periodId += 1;
  return { id: periodId, task_id, user_id, start, end: start, worked_time };
}

async function fetchAll(options: FakeOptions) {
  const { source } = await fakeSource(cache.path, options);
  await fetchRunrunitTime(source, {
    firstDay: await firstRunrunitDay(db, admin.companyId),
    from: FROM,
    importedTaskIdsFrom: await importedTaskIdsFrom(db, admin.companyId, FROM),
    cacheDir: cache.path,
    log: () => {},
  });
}

function run(overrides: Partial<ReimportOptions> = {}) {
  return runReimport({
    db,
    companyId: admin.companyId,
    cacheDir: cache.path,
    outDir: out.path,
    from: FROM,
    apply: false,
    now: () => new Date('2026-12-11T12:00:00Z'),
    log: () => {},
    ...overrides,
  });
}

const count = async (table: typeof timeEntries | typeof events) =>
  (await db.select({ n: sql<number>`count(*)::int` }).from(table))[0]!.n;

const importedOf = (taskId: string) =>
  db
    .select({
      userId: timeEntries.userId,
      workedOn: timeEntries.workedOn,
      seconds: timeEntries.durationSeconds,
    })
    .from(timeEntries)
    .where(and(eq(timeEntries.taskId, taskId), eq(timeEntries.source, 'imported')))
    .orderBy(timeEntries.workedOn);

it('the dry run reports totals before and after and changes nothing', async () => {
  const taskId = await task(100);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-03-31',
    durationSeconds: 5000,
  });
  await fetchAll({
    timeReport: [cell(100, '2026-03-02', 1200), cell(100, '2026-03-31', 600)],
    workPeriods: [
      period(100, '2026-03-02T10:00:00-03:00', 1200),
      period(100, '2026-03-31T10:00:00-03:00', 600),
    ],
  });
  const [entriesBefore, eventsBefore] = [await count(timeEntries), await count(events)];
  const summary = await run();
  expect([await count(timeEntries), await count(events)]).toEqual([entriesBefore, eventsBefore]);
  expect(summary.differenceSeconds).toBe(0);
  const months = await readFile(join(out.path, 'months.csv'), 'utf8');
  expect(months).toContain('2026-03,5000,1800,1800');
  expect(existsSync(join(out.path, 'report.md'))).toBe(true);
});

it('apply refuses while a Runrun.it person is unknown, and the mapping file unblocks it', async () => {
  const taskId = await task(101);
  await fetchAll({
    timeReport: [cell(101, '2026-04-01', 600, 'cris-teste')],
    workPeriods: [period(101, '2026-04-01T10:00:00-03:00', 600, 'cris-teste')],
  });
  const eventsBefore = await count(events);
  await expect(run({ apply: true })).rejects.toThrow(/cris-teste/);
  expect(await count(events)).toBe(eventsBefore);
  expect(await importedOf(taskId)).toEqual([]);
  const mapping = join(out.path, 'pessoas.csv');
  await writeFile(mapping, `runrunit_id,username\ncris-teste,${member.username}\n`);
  await run({ apply: true, peopleFile: mapping });
  expect(await importedOf(taskId)).toEqual([
    { userId: member.id, workedOn: '2026-04-01', seconds: 600 },
  ]);
});

it('tasks out of scope keep their imported rows exactly; tasks in scope get all their history', async () => {
  const old = await task(102);
  await seedEntry(db, admin.companyId, {
    taskId: old,
    userId: admin.id,
    source: 'imported',
    workedOn: '2025-06-30',
    durationSeconds: 9999,
  });
  const closedThisYear = await task(103);
  await seedEntry(db, admin.companyId, {
    taskId: closedThisYear,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-02-10',
    durationSeconds: 9999,
  });
  await fetchAll({
    timeReport: [
      cell(102, '2025-06-01', 600),
      cell(103, '2025-11-03', 1200),
      cell(103, '2026-02-10', 300),
    ],
    workPeriods: [
      period(102, '2025-06-01T10:00:00-03:00', 600),
      period(103, '2025-11-03T10:00:00-03:00', 1200),
      period(103, '2026-02-10T10:00:00-03:00', 300),
    ],
  });
  await run({ apply: true });
  expect(await importedOf(old)).toEqual([
    { userId: admin.id, workedOn: '2025-06-30', seconds: 9999 },
  ]);
  expect(await importedOf(closedThisYear)).toEqual([
    { userId: admin.id, workedOn: '2025-11-03', seconds: 1200 },
    { userId: admin.id, workedOn: '2026-02-10', seconds: 300 },
  ]);
});

it('a run stopped after its first batch continues and ends as one run would', async () => {
  const ids = [await task(104), await task(105), await task(106)];
  for (const taskId of ids) {
    await seedEntry(db, admin.companyId, {
      taskId,
      userId: admin.id,
      source: 'imported',
      workedOn: '2026-05-31',
      durationSeconds: 7000,
    });
  }
  await fetchAll({
    timeReport: [104, 105, 106].map((id) => cell(id, '2026-05-05', 600)),
    workPeriods: [104, 105, 106].map((id) => period(id, '2026-05-05T10:00:00-03:00', 600)),
  });
  const limits = { tasks: 1, entries: 5000 };
  await expect(
    run({
      apply: true,
      batchLimits: limits,
      onBatch: (index) => {
        if (index === 1) throw new Error('stopped');
      },
    }),
  ).rejects.toThrow('stopped');
  await run({ apply: true, batchLimits: limits });
  const again = await run({ apply: true, batchLimits: limits });
  expect(again.replaced).toBe(0);
  const added = await db.select().from(events).where(eq(events.type, 'time_entry.added'));
  const removed = await db.select().from(events).where(eq(events.type, 'time_entry.deleted'));
  expect([added.length, removed.length]).toEqual([3, 3]);
  for (const taskId of ids) {
    expect(await importedOf(taskId)).toEqual([
      { userId: admin.id, workedOn: '2026-05-05', seconds: 600 },
    ]);
  }
});

it('the report lists time registered in Axion Flow on days up to 2026-12-07', async () => {
  const taskId = await task(107);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: member.id,
    source: 'manual',
    workedOn: '2026-11-03',
    durationSeconds: 1800,
  });
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: member.id,
    source: 'manual',
    workedOn: '2026-12-09',
    durationSeconds: 60,
  });
  await fetchAll({
    timeReport: [cell(107, '2026-11-03', 600)],
    workPeriods: [period(107, '2026-11-03T10:00:00-03:00', 600)],
  });
  await run();
  const native = await readFile(join(out.path, 'native-before-cutoff.csv'), 'utf8');
  expect(native).toContain('2026-11-03');
  expect(native).toContain('1800');
  expect(native).not.toContain('2026-12-09');
});

it("after apply, imported hours per person and month equal Runrun.it's", async () => {
  const taskId = await task(108);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-08-08',
    durationSeconds: 4000,
  });
  await fetchAll({
    timeReport: [cell(108, '2026-07-01', 1000), cell(108, '2026-08-08', 500, 'bia-teste')],
    workPeriods: [
      period(108, '2026-07-01T10:00:00-03:00', 1000),
      period(108, '2026-08-08T10:00:00-03:00', 500, 'bia-teste'),
    ],
  });
  const summary = await run({ apply: true });
  expect(summary.differenceSeconds).toBe(0);
  expect((await run()).differenceSeconds).toBe(0);
  const months = await readFile(join(out.path, 'months.csv'), 'utf8');
  expect(months).toContain('2026-08,500,500,500');
});

it('apply refuses while some answers were never fetched', async () => {
  const taskId = await task(109);
  await fetchAll({ timeReport: [cell(109, '2026-04-01', 600)], workPeriods: [] });
  await rm(join(cache.path, 'responses', 'work_periods'), { recursive: true, force: true });
  const summary = await run();
  expect(summary.findings.not_fetched).toBe(1);
  await expect(run({ apply: true })).rejects.toThrow(/--fetch/);
  expect(await importedOf(taskId)).toEqual([]);
});

it('an apply stopped between saving the entries and noting its start notes it when run again', async () => {
  const taskId = await task(110);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-04-30',
    durationSeconds: 60,
  });
  await fetchAll({
    timeReport: [cell(110, '2026-04-01', 600)],
    workPeriods: [period(110, '2026-04-01T10:00:00-03:00', 600)],
  });
  await run();
  await writeFile(join(out.path, 'before.jsonl'), '');
  await run({ apply: true });
  const settings = JSON.parse(await readFile(join(out.path, 'run.json'), 'utf8')) as Record<
    string,
    string
  >;
  expect(settings.startedAt).toBeDefined();
  expect(settings.finishedAt).toBeDefined();
});
