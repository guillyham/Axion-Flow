// The hours report and the on-screen timesheet read totals and one page from PostgreSQL, not every
// entry of the period. Reading every entry made a year of a company of 80,000 tasks take 5.6 s
// and a month of 800,000 tasks 8 s (docs/reports/2026-12-03-scale-simulation.md, section D).
// Raw inserts: the commands are not what is tested here.
import { tasks, timeEntries, type Db } from '@rr/db';
import { newId } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

const ENTRIES = 600;

let t: TestApp;
let cookie: string;

async function post(path: string, payload: object) {
  const response = await t.app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie },
    payload,
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}

/**
 * Rows PostgreSQL returned to the app, while `action` runs, for statements that read time entries
 * (so the app's background work, such as dispatching events, does not count).
 */
async function timeRowsReturnedBy(db: Db, action: () => Promise<unknown>): Promise<number> {
  const pool = db.$client;
  const original = pool.query.bind(pool);
  let rows = 0;
  pool.query = (async (...args: Parameters<typeof original>) => {
    const result = await (original as (...a: unknown[]) => Promise<{ rows?: unknown[] }>)(...args);
    const config = args[0] as string | { text?: string };
    const text = typeof config === 'string' ? config : (config.text ?? '');
    if (text.includes('"time_entries"')) rows += result.rows?.length ?? 0;
    return result;
  }) as typeof pool.query;
  try {
    await action();
  } finally {
    pool.query = original;
  }
  return rows;
}

beforeAll(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
  const clientId = (await post('/clients', { name: 'Cliente' })).id;
  const projectId = (await post('/projects', { name: 'Projeto', clientId })).id;
  const boardId = (await post('/boards', { name: 'Quadro' })).id;
  const taskIds = [
    (await post('/tasks', { boardId, projectId, title: 'Com projeto' })).id,
    (await post('/tasks', { boardId, projectId, title: 'Sem projeto' })).id,
  ];
  // Every new task belongs to a project; older data and imports may still have none.
  await t.db.update(tasks).set({ projectId: null }).where(eq(tasks.id, taskIds[1]!));
  // Two people's worth of groups at most: one person, one project and none.
  await t.db.insert(timeEntries).values(
    Array.from({ length: ENTRIES }, (_, index) => ({
      id: newId(),
      companyId: admin.companyId,
      taskId: taskIds[index % 2]!,
      userId: admin.id,
      source: 'manual' as const,
      workedOn: `2026-11-${String((index % 28) + 1).padStart(2, '0')}`,
      durationSeconds: 60,
    })),
  );
}, 120_000);
afterAll(async () => t?.close());

const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };

test('the hours report reads totals per person and project, not every entry', async () => {
  let report: { totalSeconds: number } | undefined;
  const rows = await timeRowsReturnedBy(t.db, async () => {
    report = await post('/reports/hours', NOVEMBER);
  });
  expect(report!.totalSeconds).toBe(ENTRIES * 60);
  // Before: the 600 entries. Now two totals (one person, a project and none).
  expect(rows).toBeLessThanOrEqual(2);
});

test('the timesheet reads the lines of its page, not every entry', async () => {
  let report: { totalRows: number; rows: unknown[] } | undefined;
  const rows = await timeRowsReturnedBy(t.db, async () => {
    report = await post('/reports/timesheet', { ...NOVEMBER, page: 3 });
  });
  expect(report!.totalRows).toBe(ENTRIES);
  expect(report!.rows).toHaveLength(50);
  // Before: the 600 entries. Now the page's 50 ids and their 50 lines.
  expect(rows).toBeLessThanOrEqual(100);
});

test('the timesheet grouped by task reads one row per task, not every entry', async () => {
  let report: { totalRows: number; totalSeconds: number } | undefined;
  const rows = await timeRowsReturnedBy(t.db, async () => {
    report = await post('/reports/timesheet', { ...NOVEMBER, groupTasks: true });
  });
  expect(report).toMatchObject({ totalRows: 2, totalSeconds: ENTRIES * 60 });
  // The page's two task ids and their two lines.
  expect(rows).toBeLessThanOrEqual(4);
});
