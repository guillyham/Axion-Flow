// `time_entries.reimport`: one batch of tasks gets the imported entries Runrun.it says it should
// have, with an event for every removal and addition, and nothing else changes. Synthetic data.
import { events, timeEntries, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { executeCommand } from '../../commands/bus.js';
import { seedCompany, type TestUser } from '../../test/helpers.js';
import { importerActor } from '../imported-rows.js';
import type { WantedEntry } from './reconcile.js';
import { reimportTimeCommand } from './reimport-command.js';
import { seedEntry, seedImportedTask } from './test-setup.js';

let db: Db;
let drop: () => Promise<void>;
let admin: TestUser;
let member: TestUser;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({ admin, member } = await seedCompany(db));
});

afterEach(async () => {
  await drop();
});

function period(userId: string, workedOn: string, seconds: number, start: string): WantedEntry {
  const end = new Date(Date.parse(start) + seconds * 1000).toISOString();
  return {
    userId,
    workedOn,
    durationSeconds: seconds,
    startedAt: start,
    endedAt: end,
    stageId: null,
    note: null,
  };
}

function reimport(tasks: { taskId: string; wanted: WantedEntry[] }[]) {
  const ctx = { actor: importerActor(admin.companyId), now: new Date('2026-12-11T12:00:00Z') };
  return executeCommand(db, ctx, reimportTimeCommand, { tasks });
}

const entriesOf = (taskId: string) =>
  db.select().from(timeEntries).where(eq(timeEntries.taskId, taskId)).orderBy(asc(timeEntries.id));
const allEvents = () => db.select().from(events).orderBy(asc(events.seq));

it("replaces a task's imported entries and writes an event for each removal and addition", async () => {
  const taskId = await seedImportedTask(db, admin, 9001);
  const oldId = await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-11-20',
    durationSeconds: 90_000,
  });
  const eventsBefore = (await allEvents()).length;
  const { result } = await reimport([
    {
      taskId,
      wanted: [
        period(member.id, '2026-03-10', 1800, '2026-03-10T12:00:00.000Z'),
        period(member.id, '2026-11-20', 600, '2026-11-20T12:00:00.000Z'),
      ],
    },
  ]);
  expect(result).toEqual({ unchanged: 0, replaced: 1, removedEntries: 1, addedEntries: 2 });
  const rows = await entriesOf(taskId);
  expect(rows.map((row) => [row.source, row.userId, row.workedOn, row.durationSeconds])).toEqual(
    expect.arrayContaining([
      ['imported', member.id, '2026-03-10', 1800],
      ['imported', member.id, '2026-11-20', 600],
    ]),
  );
  expect(rows.find((row) => row.workedOn === '2026-03-10')!.startedAt).toEqual(
    new Date('2026-03-10T12:00:00Z'),
  );
  const written = (await allEvents()).slice(eventsBefore);
  expect(written.map((event) => event.type).sort()).toEqual([
    'time_entry.added',
    'time_entry.added',
    'time_entry.deleted',
  ]);
  const removal = written.find((event) => event.type === 'time_entry.deleted')!;
  expect(removal.entityId).toBe(oldId);
  expect(removal.payload).toMatchObject({
    source: 'imported',
    before: { workedOn: '2026-11-20', durationSeconds: 90_000, startedAt: null },
  });
});

it('timer and manual entries and a running timer are left exactly as they were, with their events', async () => {
  const taskId = await seedImportedTask(db, admin, 9002);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-05-05',
    durationSeconds: 7200,
  });
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'timer',
    workedOn: '2026-12-09',
    durationSeconds: 1200,
    startedAt: new Date('2026-12-09T12:00:00Z'),
    endedAt: new Date('2026-12-09T12:20:00Z'),
  });
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: member.id,
    source: 'manual',
    workedOn: '2026-05-05',
    durationSeconds: -600,
    note: 'Esquecimento',
  });
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: member.id,
    source: 'timer',
    workedOn: '2026-12-10',
    durationSeconds: 0,
    startedAt: new Date('2026-12-10T12:00:00Z'),
  });
  const native = async () => (await entriesOf(taskId)).filter((row) => row.source !== 'imported');
  const nativeBefore = await native();
  const eventsBefore = await allEvents();
  await reimport([
    { taskId, wanted: [period(admin.id, '2026-05-05', 3600, '2026-05-05T12:00:00.000Z')] },
  ]);
  expect(await native()).toEqual(nativeBefore);
  expect((await allEvents()).slice(0, eventsBefore.length)).toEqual(eventsBefore);
});

it('running it again changes nothing', async () => {
  const taskId = await seedImportedTask(db, admin, 9003);
  const wanted = [
    period(admin.id, '2026-05-05', 3600, '2026-05-05T12:00:00.000Z'),
    {
      userId: admin.id,
      workedOn: '2026-05-06',
      durationSeconds: 900,
      startedAt: null,
      endedAt: null,
      stageId: null,
      note: null,
    },
  ];
  await reimport([{ taskId, wanted }]);
  const rowsAfterFirst = await entriesOf(taskId);
  const eventsAfterFirst = (await allEvents()).length;
  const { result } = await reimport([{ taskId, wanted: [...wanted].reverse() }]);
  expect(result).toEqual({ unchanged: 1, replaced: 0, removedEntries: 0, addedEntries: 0 });
  expect(await entriesOf(taskId)).toEqual(rowsAfterFirst);
  expect((await allEvents()).length).toBe(eventsAfterFirst);
});

it("an empty wanted list removes the task's imported entries", async () => {
  const taskId = await seedImportedTask(db, admin, 9004);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-05-05',
    durationSeconds: 60,
  });
  await reimport([{ taskId, wanted: [] }]);
  expect(await entriesOf(taskId)).toEqual([]);
});

// Regression: a task closed in a period brought months of hours into it, because its whole
// Runrun.it total was dated on the close day.
it("a task closed in a period shows only that period's hours", async () => {
  const taskId = await seedImportedTask(db, admin, 9005);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-11-20',
    durationSeconds: 9000,
  });
  await reimport([
    {
      taskId,
      wanted: [
        period(admin.id, '2026-03-10', 3600, '2026-03-10T12:00:00.000Z'),
        period(admin.id, '2026-07-01', 3600, '2026-07-01T12:00:00.000Z'),
        period(admin.id, '2026-11-20', 1800, '2026-11-20T12:00:00.000Z'),
      ],
    },
  ]);
  const [november] = await db
    .select({ seconds: sql<number>`sum(${timeEntries.durationSeconds})::int` })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.taskId, taskId),
        gte(timeEntries.workedOn, '2026-11-01'),
        lte(timeEntries.workedOn, '2026-11-30'),
      ),
    );
  expect(november!.seconds).toBe(1800);
});

// Runrun.it's Timesheet lists time typed off as a negative "Não" line; imported, it stays one.
it('time typed off in Runrun.it comes in as a negative imported entry', async () => {
  const taskId = await seedImportedTask(db, admin, 9006);
  await reimport([
    {
      taskId,
      wanted: [
        {
          userId: admin.id,
          workedOn: '2026-05-05',
          durationSeconds: -1800,
          startedAt: null,
          endedAt: null,
          stageId: null,
          note: null,
        },
      ],
    },
  ]);
  expect((await entriesOf(taskId)).map((row) => [row.source, row.durationSeconds])).toEqual([
    ['imported', -1800],
  ]);
});
