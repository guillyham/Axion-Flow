// The readable layer of time records (migration 0024, docs/database.md): `report_time_entries`,
// the worked hours in `report_tasks`, `report_task_assignees` and `report_people`, and the time
// lines of `report_task_history`, read the way a spreadsheet reads them, as plain values.
import { eventPayloads, newId, type EventType } from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { Client as Connection, QueryResultRow as RowDataPacket } from 'pg';
import { reportTestClient } from './report-test-client.js';
import type { Db } from './client.js';
import {
  boards,
  boardStages,
  clients,
  companies,
  events,
  projects,
  taskAssignees,
  tasks,
  timeEntries,
  users,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
/** Reads dates as text, like a spreadsheet does (report-test-client.ts). */
let reader: Connection;

const ids = {
  company: newId(),
  ana: newId(),
  bruno: newId(),
  board: newId(),
  backlog: newId(),
  working: newId(),
  client: newId(),
  project: newId(),
  logo: newId(),
  site: newId(),
  timer: newId(),
  beforeMidnight: newId(),
  afterMidnight: newId(),
  manual: newId(),
  removal: newId(),
  running: newId(),
};

async function recordEvent(type: EventType, entityId: string, payload: unknown, at: string) {
  eventPayloads[type].parse(payload);
  await db.insert(events).values({
    id: newId(),
    companyId: ids.company,
    type,
    entityType: type.split('.')[0]!,
    entityId,
    actorType: 'user',
    actorId: ids.ana,
    payload,
    occurredAt: new Date(at),
  });
}

async function viewRows(view: string, where = '') {
  const { rows: rows } = await reader.query<RowDataPacket>(`SELECT * FROM ${view} ${where}`);
  return rows.map((row) => ({ ...row }));
}

beforeAll(async () => {
  const testDb = await createTestDb();
  ({ db, drop } = testDb);
  reader = await reportTestClient(testDb.url);

  await db
    .insert(companies)
    .values({ id: ids.company, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  const member = await builtInProfileIdFor(db, ids.company, 'member');
  await db.insert(users).values([
    {
      id: ids.ana,
      companyId: ids.company,
      username: 'ana',
      name: 'Ana Souza',
      role: 'member',
      profileId: member,
    },
    {
      id: ids.bruno,
      companyId: ids.company,
      username: 'bruno',
      name: 'Bruno Lima',
      role: 'member',
      profileId: member,
    },
  ]);
  await db.insert(boards).values({ id: ids.board, companyId: ids.company, name: 'Marketing' });
  await db.insert(boardStages).values([
    {
      id: ids.backlog,
      companyId: ids.company,
      boardId: ids.board,
      name: 'Backlog',
      position: 'a0',
      isFixed: true,
    },
    {
      id: ids.working,
      companyId: ids.company,
      boardId: ids.board,
      name: 'Trabalhando',
      position: 'a1',
      timeBehaviour: 'counting',
    },
  ]);
  await db.insert(clients).values({ id: ids.client, companyId: ids.company, name: 'Padaria' });
  await db
    .insert(projects)
    .values({ id: ids.project, companyId: ids.company, clientId: ids.client, name: 'Site novo' });
  await db.insert(tasks).values([
    {
      id: ids.logo,
      companyId: ids.company,
      number: 1,
      title: 'Criar logo',
      boardId: ids.board,
      stageId: ids.working,
      projectId: ids.project,
      position: 'a0',
    },
    {
      id: ids.site,
      companyId: ids.company,
      number: 2,
      title: 'Montar site',
      boardId: ids.board,
      stageId: ids.working,
      position: 'a1',
    },
  ]);
  await db.insert(taskAssignees).values([
    { taskId: ids.logo, userId: ids.ana, position: 0 },
    { taskId: ids.logo, userId: ids.bruno, position: 1 },
  ]);

  const entry = { companyId: ids.company, taskId: ids.logo, stageId: ids.working };
  await db.insert(timeEntries).values([
    // 10:00 to 11:30 in São Paulo.
    {
      ...entry,
      id: ids.timer,
      userId: ids.ana,
      source: 'timer',
      startedAt: new Date('2026-01-16T13:00:00.000Z'),
      endedAt: new Date('2026-01-16T14:30:00.000Z'),
      workedOn: '2026-01-16',
      durationSeconds: 5400,
    },
    // A timer from 23:00 to 01:00 in São Paulo, saved as one row per day.
    {
      ...entry,
      id: ids.beforeMidnight,
      userId: ids.ana,
      source: 'timer',
      startedAt: new Date('2026-01-17T02:00:00.000Z'),
      endedAt: new Date('2026-01-17T03:00:00.000Z'),
      workedOn: '2026-01-16',
      durationSeconds: 3600,
    },
    {
      ...entry,
      id: ids.afterMidnight,
      userId: ids.ana,
      source: 'timer',
      startedAt: new Date('2026-01-17T03:00:00.000Z'),
      endedAt: new Date('2026-01-17T04:00:00.000Z'),
      workedOn: '2026-01-17',
      durationSeconds: 3600,
    },
    {
      ...entry,
      id: ids.manual,
      userId: ids.bruno,
      source: 'manual',
      workedOn: '2026-01-16',
      durationSeconds: 1800,
      note: 'Reunião com o cliente',
    },
    {
      ...entry,
      id: ids.removal,
      userId: ids.ana,
      source: 'manual',
      workedOn: '2026-01-16',
      durationSeconds: -900,
    },
    // Running since an hour ago, on the other task.
    {
      ...entry,
      id: ids.running,
      taskId: ids.site,
      userId: ids.bruno,
      source: 'timer',
      startedAt: new Date(Date.now() - 3_600_000),
      workedOn: '2026-01-18',
      durationSeconds: 0,
    },
  ]);

  const about = { taskId: ids.logo, userId: ids.ana };
  await recordEvent(
    'time_entry.started',
    ids.timer,
    {
      after: {
        ...about,
        startedAt: '2026-01-16T13:00:00.000Z',
        workedOn: '2026-01-16',
        stageId: ids.working,
      },
    },
    '2026-01-16T13:00:00.000Z',
  );
  await recordEvent(
    'time_entry.stopped',
    ids.timer,
    {
      ...about,
      reason: 'paused',
      endedAt: '2026-01-16T14:30:00.000Z',
      pieces: [
        {
          entryId: ids.timer,
          startedAt: '2026-01-16T13:00:00.000Z',
          endedAt: '2026-01-16T14:30:00.000Z',
          workedOn: '2026-01-16',
          durationSeconds: 5400,
        },
      ],
    },
    '2026-01-16T14:30:00.000Z',
  );
  await recordEvent(
    'time_entry.added',
    ids.removal,
    {
      after: {
        ...about,
        source: 'manual',
        workedOn: '2026-01-16',
        durationSeconds: -900,
        note: null,
        stageId: null,
      },
    },
    '2026-01-16T15:00:00.000Z',
  );
  await recordEvent(
    'time_entry.updated',
    ids.removal,
    { ...about, before: { durationSeconds: -900 }, after: { durationSeconds: -600 } },
    '2026-01-16T15:05:00.000Z',
  );
  await db
    .update(timeEntries)
    .set({ durationSeconds: -600 })
    .where(eq(timeEntries.id, ids.removal));
});

afterAll(async () => {
  await reader?.end();
  await drop?.();
});

test('report_time_entries shows one row per entry, with names, the local day and hours', async () => {
  const rows = await viewRows(
    'report_time_entries',
    "WHERE is_running = 'Não' ORDER BY started_at NULLS FIRST, hours",
  );

  expect(rows.map((row) => [row.person, row.worked_on, row.source, row.hours])).toEqual([
    ['Ana Souza', '2026-01-16', 'Ajuste manual', '-0.17'],
    ['Bruno Lima', '2026-01-16', 'Ajuste manual', '0.50'],
    ['Ana Souza', '2026-01-16', 'Cronômetro', '1.50'],
    ['Ana Souza', '2026-01-16', 'Cronômetro', '1.00'],
    ['Ana Souza', '2026-01-17', 'Cronômetro', '1.00'],
  ]);
  const timer = rows.find((row) => row.time_entry_id === ids.timer);
  expect(timer).toMatchObject({
    person_username: 'ana',
    task_number: 1,
    task_title: 'Criar logo',
    board: 'Marketing',
    stage: 'Trabalhando',
    project: 'Site novo',
    client: 'Padaria',
    is_running: 'Não',
    started_at: '2026-01-16 10:00:00.000',
    ended_at: '2026-01-16 11:30:00.000',
    note: null,
    company_name: 'Agência Fluxo',
    task_id: ids.logo,
    user_id: ids.ana,
    company_id: ids.company,
  });
  expect(rows.find((row) => row.time_entry_id === ids.manual)).toMatchObject({
    started_at: null,
    ended_at: null,
    note: 'Reunião com o cliente',
  });
});

test('report_time_entries counts a running timer up to now', async () => {
  const [running] = await viewRows('report_time_entries', "WHERE is_running = 'Sim'");

  expect(running).toMatchObject({ person: 'Bruno Lima', task_number: 2, ended_at: null });
  expect(Number(running!.hours)).toBeCloseTo(1, 1);
});

test('report_tasks adds up everyone’s hours on each task', async () => {
  const rows = await viewRows('report_tasks', 'ORDER BY task_number');

  // 1.5 + 1 + 1 − 0.1667 (Ana) + 0.5 (Bruno).
  expect(rows[0]!.worked_hours).toBe('3.83');
  expect(Number(rows[1]!.worked_hours)).toBeCloseTo(1, 1);
});

test('report_task_assignees gives each assignee their own hours on the task', async () => {
  const rows = await viewRows('report_task_assignees', 'ORDER BY assignee_order');

  expect(rows.map((row) => [row.person, row.worked_hours])).toEqual([
    ['Ana Souza', '3.33'],
    ['Bruno Lima', '0.50'],
  ]);
});

test('report_people adds up each person’s hours on every task', async () => {
  const rows = await viewRows('report_people', 'ORDER BY name');
  const hoursOf = new Map(rows.map((row) => [row.name, row.worked_hours]));

  expect(hoursOf.get('Ana Souza')).toBe('3.33');
  // 0.5 on the logo, and the timer running for about an hour on the second task.
  expect(Number(hoursOf.get('Bruno Lima'))).toBeCloseTo(1.5, 1);
});

test('report_task_history names play, pause and adjustments, with their durations', async () => {
  const rows = await viewRows('report_task_history', 'ORDER BY event_sequence');

  expect(rows.map((row) => [row.task_number, row.action, row.from_value, row.to_value])).toEqual([
    [1, 'Iniciou trabalho na tarefa', null, null],
    [1, 'Pausou o trabalho na tarefa', null, '1h30'],
    [1, 'Removeu tempo', null, '-0h15'],
    [1, 'Alterou um ajuste de tempo', '-0h15', '-0h10'],
  ]);
});

// Regression (migration 0028): a pause caused by playing another task read "Pausou (deu play em
// outra tarefa)" without saying which. Since the stop event names it, the view does too; older
// switches still read without it. Runs last: it adds events the history test above does not expect.
test('report_task_history names the task a switch played instead, when the event has it', async () => {
  const about = { taskId: ids.logo, userId: ids.ana };
  const switched = (minute: string, extra: object) => ({
    ...about,
    reason: 'switched',
    ...extra,
    endedAt: `2026-01-17T10:${minute}:00.000Z`,
    pieces: [
      {
        entryId: ids.timer,
        startedAt: '2026-01-17T10:00:00.000Z',
        endedAt: `2026-01-17T10:${minute}:00.000Z`,
        workedOn: '2026-01-17',
        durationSeconds: Number(minute) * 60,
      },
    ],
  });
  await recordEvent(
    'time_entry.stopped',
    ids.timer,
    switched('10', {}),
    '2026-01-17T10:10:00.000Z',
  );
  await recordEvent(
    'time_entry.stopped',
    ids.timer,
    switched('20', { switchedToTaskId: ids.logo, switchedToTaskNumber: 1234 }),
    '2026-01-17T10:20:00.000Z',
  );

  const rows = await viewRows(
    'report_task_history',
    'WHERE action COLLATE "C" LIKE \'Pausou o trabalho na tarefa ao iniciar%\' ORDER BY event_sequence',
  );

  expect(rows.map((row) => [row.action, row.to_value])).toEqual([
    ['Pausou o trabalho na tarefa ao iniciar outra tarefa', '0h10'],
    ['Pausou o trabalho na tarefa ao iniciar a #1234', '0h20'],
  ]);
});
