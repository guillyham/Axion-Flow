// Regression: the hours report and the timesheet of a period with time on more than 65,535 tasks answered 500. The
// report read the tags of every task in the period with one bind parameter per task id, and
// PostgreSQL takes at most 65,535 parameters in a statement. Found by the scale simulation
// (docs/reports/2026-12-03-scale-simulation.md): a month of a company of 800,000 tasks.
//
// Raw inserts: 66,000 tasks through commands would take many minutes, and the commands are not
// what is tested here.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

const TASKS = 66_000;
const WORKED_ON = '2026-11-10';

let t: TestApp;
let world: TaskWorld;

beforeAll(async () => {
  t = await buildTestApp();
  world = await createTaskWorld(t.db);
  const at = `${WORKED_ON}T12:00:00Z`;
  // Ids shaped like the app's: 26 characters, unique by number.
  await t.db.execute(sql`
    INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, created_at, updated_at)
    SELECT 'T' || lpad(n::text, 25, '0'), ${world.admin.companyId}, 100000 + n, 'Tarefa ' || n,
           ${world.boardId}, ${world.backlogId}, 'd' || lpad(n::text, 8, '0'), ${at}, ${at}
    FROM generate_series(1, ${TASKS}) AS n`);
  await t.db.execute(sql`
    INSERT INTO time_entries (id, company_id, task_id, user_id, source, worked_on, duration_seconds, created_at, updated_at)
    SELECT 'E' || lpad(n::text, 25, '0'), ${world.admin.companyId}, 'T' || lpad(n::text, 25, '0'),
           ${world.member.id}, 'manual', ${WORKED_ON}, 600, ${at}, ${at}
    FROM generate_series(1, ${TASKS}) AS n`);
  await t.db.execute(sql`ANALYZE tasks, time_entries`);
}, 120_000);
afterAll(async () => t?.close());

test('the hours report answers for a period with time on more than 65,535 tasks', async () => {
  const cookie = await loginAs(t.app, world.admin);
  const response = await t.app.inject({
    method: 'POST',
    url: '/api/v1/reports/hours',
    headers: { cookie },
    payload: { from: WORKED_ON, to: WORKED_ON },
  });
  expect(response.statusCode, response.body).toBe(200);
  // Ten minutes on each task, all of them counted.
  expect(response.json().totalSeconds).toBe(TASKS * 600);
}, 120_000);

test('the timesheet answers for the same period', async () => {
  const cookie = await loginAs(t.app, world.admin);
  const response = await t.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet',
    headers: { cookie },
    payload: { from: WORKED_ON, to: WORKED_ON },
  });
  expect(response.statusCode, response.body).toBe(200);
}, 120_000);

test('the timesheet grouped by task answers for the same period', async () => {
  const cookie = await loginAs(t.app, world.admin);
  const response = await t.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet',
    headers: { cookie },
    payload: { from: WORKED_ON, to: WORKED_ON, groupTasks: true },
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json()).toMatchObject({ totalRows: TASKS, totalSeconds: TASKS * 600 });
}, 120_000);
