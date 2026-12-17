// Bug 2026-12-17: the spreadsheets' hours left running timers on the day they were started
// (report_daily_hours) or out altogether (report_sprint_capacity). Both count them up to now, each
// part on its day (0026_running_timer_hours.sql), like the application.
import { localDate, newId } from '@rr/shared';
import type { Client as Connection } from 'pg';
import { reportTestClient } from './report-test-client.js';
import type { Db } from './client.js';
import {
  boardMembers,
  boards,
  boardStages,
  companies,
  sprintParticipants,
  taskAssignees,
  tasks,
  timeEntries,
  users,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

const ZONE = 'America/Sao_Paulo';
const HOUR = 3_600_000;
const ESTIMATE_HOURS = 100;

let db: Db;
let drop: () => Promise<void>;
let reader: Connection;

const now = new Date();
const today = localDate(now, ZONE);
const yesterday = localDate(new Date(now.getTime() - 24 * HOUR), ZONE);
/** São Paulo keeps UTC-3 all year. */
const midnight = new Date(`${today}T03:00:00Z`);
const ids = { company: newId(), ana: newId(), board: newId(), stage: newId(), task: newId() };

beforeAll(async () => {
  const testDb = await createTestDb();
  ({ db, drop } = testDb);
  reader = await reportTestClient(testDb.url);
  const ofCompany = { companyId: ids.company };
  await db.insert(companies).values({ id: ids.company, name: 'Agência Fluxo', timezone: ZONE });
  // Nobody saved a schedule, so every second of the timer counts.
  await db.insert(users).values({
    ...ofCompany,
    id: ids.ana,
    username: 'ana',
    name: 'Ana Souza',
    role: 'member',
    profileId: await builtInProfileIdFor(db, ids.company, 'member'),
    createdAt: new Date(midnight.getTime() - 12 * HOUR),
  });
  // The sprint begins today.
  await db.insert(boards).values({
    ...ofCompany,
    id: ids.board,
    name: 'Sprint',
    isSprint: true,
    sprintStartsOn: today,
    sprintEndsOn: localDate(new Date(now.getTime() + 10 * 24 * HOUR), ZONE),
  });
  await db.insert(boardStages).values({
    ...ofCompany,
    id: ids.stage,
    boardId: ids.board,
    name: 'Backlog',
    position: 'a0',
    isFixed: true,
  });
  await db.insert(boardMembers).values({ ...ofCompany, boardId: ids.board, userId: ids.ana });
  await db.insert(sprintParticipants).values({ ...ofCompany, boardId: ids.board, userId: ids.ana });
  await db.insert(tasks).values({
    ...ofCompany,
    id: ids.task,
    number: 1,
    title: 'Criar logo',
    boardId: ids.board,
    stageId: ids.stage,
    position: 'a0',
    estimateMinutes: ESTIMATE_HOURS * 60,
  });
  await db.insert(taskAssignees).values({
    ...ofCompany,
    taskId: ids.task,
    userId: ids.ana,
    position: 0,
  });
  // Started at 22:00 yesterday and still running.
  await db.insert(timeEntries).values({
    ...ofCompany,
    id: newId(),
    taskId: ids.task,
    userId: ids.ana,
    source: 'timer',
    startedAt: new Date(midnight.getTime() - 2 * HOUR),
    workedOn: yesterday,
    durationSeconds: 0,
  });
});
afterAll(async () => {
  await reader?.end();
  await drop?.();
});

test('report_daily_hours gives each day its part of a timer left running overnight', async () => {
  const { rows } = await reader.query(
    'SELECT worked_on, worked_hours FROM report_daily_hours ORDER BY worked_on',
  );

  const hoursToday = (Date.now() - midnight.getTime()) / HOUR;
  expect(rows.map((row) => row.worked_on)).toEqual([yesterday, today]);
  expect(Number(rows[0]!.worked_hours)).toBe(2);
  expect(Number(rows[1]!.worked_hours)).toBeCloseTo(hoursToday, 1);
});

test('report_sprint_capacity takes the timer from the estimate, yesterday out of the sprint', async () => {
  const { rows } = await reader.query('SELECT allocated_hours FROM report_sprint_capacity');

  // Today's part is worked in the sprint and off the estimate; yesterday's only off the estimate.
  expect(rows).toHaveLength(1);
  expect(Number(rows[0]!.allocated_hours)).toBeCloseTo(ESTIMATE_HOURS - 2, 1);
});
