// Load: a sprint's Capacidade and Gráficos do sprint after a big import. The owner's installation,
// after Runrun.it's 61,000 tasks, took long to show either (2026-12-10). This builds a company like
// it, made up, with the scale generator: 150 people, 150 boards, 61,000 tasks over five years,
// 157,000 time entries, a sprint of 4,000 tasks with a long history (moves, estimate changes,
// thousands of description autosaves, a thousand imported tasks) and boards of 20,000 and 8,000
// tasks. It times the requests the two screens send, as an administrator and a member, against
// budgets that keep them from slowing down again, prints what it measured, and checks the plans
// that made them slow do not come back (docs/reports/2026-12-10-sprint-screens-load.md).
// That the answers did not change: daily-series.equivalence.regression.test.ts and
// task-histories-answers.regression.test.ts.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { statementsOf, tableRowsReadBy } from '../test/plan-reads.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import { giveSprintHistory } from '../test/scale/scale-sprint-history.js';
import type { ScaleSizes } from '../test/scale/scale-sizes.js';

/** About the owner's installation after the import, every part made up. */
const IMPORT_SCALE: ScaleSizes = {
  people: 150,
  teams: 20,
  boards: 150,
  tasks: 61_000,
  largeBoardTasks: [20_000, 8_000],
  sprintBoards: 8,
  sprintBoardTasks: 3_000,
  tags: 40,
  taskTypes: 10,
  clients: 30,
  projects: 120,
  commentsPerTask: 0.7,
  timeEntriesPerTask: 3,
  followersPerTask: 0.3,
  tagsPerTask: 0.5,
  notificationsPerPerson: 40,
  historyYears: 5,
};
const TRIES = 5;

// Budgets, in milliseconds, well above what a developer machine measures (docs/reports/
// 2026-12-10-sprint-screens-load.md: the charts in 155–185, Capacidade in 185–230, the board's
// time in 15–30, the two together in 250–380, the 20,000-task board's charts in 900–1,340; before,
// the charts took 930–1,360, Capacidade 290–400, the two together 860–920 and the big board's
// charts 1,660–2,210), so a busy machine passes. The big board's budget only stops a large slip.
// The reads that made these slow are checked apart, whatever the machine: the plans below.
/** The sprint's charts: its tasks' history replayed day by day. */
const CHARTS_MS = 600;
/** The sprint's Capacidade: everyone's pool, tasks and time. */
const CAPACITY_MS = 500;
/** The board's time per task (the cards' clocks). */
const TIME_MS = 150;
/** Gráficos do sprint as it opens: the charts and the capacity summary at once. */
const CHARTS_DIALOG_MS = 800;
/** The charts of the 20,000-task board, the longest history there is. */
const BIG_BOARD_CHARTS_MS = 2_500;

let t: TestApp;
let world: ScaleWorld;
let sprintId: string;
const cookies = {} as Record<'admin' | 'member', string>;

/** Four periods of time off a year for everyone, over the whole history. */
async function addTimeOff(now: Date) {
  await t.db.$client.query(
    `INSERT INTO user_time_off (id, user_id, starts_on, ends_on, created_at, updated_at)
     SELECT upper(substr(md5(u.username || ':' || k), 1, 26)), u.id,
            ($2::timestamptz - interval '5 years' + k * interval '91 days')::date,
            ($2::timestamptz - interval '5 years' + k * interval '91 days' + interval '4 days')::date,
            $2, $2
     FROM users u, generate_series(0, 20) AS k WHERE u.company_id = $1`,
    [world.companyId, now],
  );
}

beforeAll(async () => {
  t = await buildTestApp();
  const now = new Date();
  world = await generateScaleData(t.db, IMPORT_SCALE, { now });
  const sprint = world.boards.find((board) => board.kind === 'sprint')!;
  sprintId = sprint.id;
  await giveSprintHistory(t.db, world.companyId, sprint);
  await addTimeOff(now);
  await t.db.$client.query('VACUUM (ANALYZE)');
  for (const who of ['admin', 'member'] as const)
    cookies[who] = await loginAs(t.app, world.personas[who]);
  // The first request warms the server up (schemas, pool); it is not what is measured.
  await t.app.inject({
    method: 'GET',
    url: `/api/v1/boards/${sprintId}`,
    headers: { cookie: cookies.admin },
  });
}, 3_600_000);

afterAll(async () => {
  await t?.close();
});

/**
 * Prints a measurement. Straight to stdout: Vitest's worker threads drop `console.log` here, and
 * the numbers are what this file is for.
 */
function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The fastest of TRIES of sending these requests together, and their bodies' size. */
async function timed(cookie: string, paths: string[]) {
  let fastest = Number.POSITIVE_INFINITY;
  let bytes = 0;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const startedAt = performance.now();
    const responses = await Promise.all(
      paths.map((path) =>
        t.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } }),
      ),
    );
    fastest = Math.min(fastest, performance.now() - startedAt);
    for (const res of responses) expect(res.statusCode, res.body).toBe(200);
    bytes = responses.reduce((sum, res) => sum + res.rawPayload.length, 0);
  }
  return { ms: Math.round(fastest), kb: Math.round(bytes / 1024) };
}

function get(path: string, who: 'admin' | 'member') {
  return t.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie: cookies[who] } });
}

describe.each(['admin', 'member'] as const)('the sprint screens, as %s', (who) => {
  test('each request, and the charts dialog at once, stay within their budgets', async () => {
    const charts = `/boards/${sprintId}/charts`;
    const capacity = `/boards/${sprintId}/capacity`;
    const requests = [
      { request: 'GET /boards/:id/charts', paths: [charts], budgetMs: CHARTS_MS },
      { request: 'GET /boards/:id/capacity', paths: [capacity], budgetMs: CAPACITY_MS },
      { request: 'GET /boards/:id/time', paths: [`/boards/${sprintId}/time`], budgetMs: TIME_MS },
      {
        request: 'charts and capacity at once',
        paths: [charts, capacity],
        budgetMs: CHARTS_DIALOG_MS,
      },
      {
        request: 'charts of the 20,000-task board',
        paths: [`/boards/${world.boards[0]!.id}/charts`],
        budgetMs: BIG_BOARD_CHARTS_MS,
      },
    ];
    const rows: { request: string; ms: number; kb: number; budgetMs: number }[] = [];
    for (const { request, paths, budgetMs } of requests)
      rows.push({ request, budgetMs, ...(await timed(cookies[who], paths)) });

    print(`\n${who}:`);
    for (const row of rows) {
      const ms = `${String(row.ms).padStart(6)} ms`;
      print(
        `  ${row.request.padEnd(44)} ${ms} ${String(row.kb).padStart(6)} KB  (at most ${row.budgetMs} ms)`,
      );
    }
    for (const row of rows) expect(row.ms, row.request).toBeLessThan(row.budgetMs);
  });
});

type PlanNode = { 'Node Type'?: string; 'Index Name'?: string; Plans?: PlanNode[] };

/** The indexes the read statements of `action` go through, by name. */
async function indexesUsedBy(action: () => Promise<unknown>): Promise<Set<string>> {
  const used = new Set<string>();
  const visit = (node: PlanNode) => {
    if (node['Index Name']) used.add(node['Index Name']);
    for (const child of node.Plans ?? []) visit(child);
  };
  for (const statement of await statementsOf(t.db, action)) {
    if (!/^\s*(select|with)/i.test(statement.text)) continue;
    const { rows } = await t.db.$client.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
      `EXPLAIN (FORMAT JSON) ${statement.text}`,
      statement.values,
    );
    visit(rows[0]!['QUERY PLAN'][0].Plan);
  }
  return used;
}

test('the charts read their tasks’ events through the chart events index', async () => {
  // Before: every event of the chart types, description autosaves and all, by the plain
  // entity index, then sorted on disk.
  expect(await indexesUsedBy(() => get(`/boards/${sprintId}/charts`, 'member'))).toContain(
    'events_task_chart_idx',
  );
});

test('Capacidade reads the time of the sprint’s tasks, not every time entry', async () => {
  const { rows } = await t.db.$client.query<{ entries: string }>(
    `SELECT count(*) AS entries FROM time_entries e JOIN tasks x ON x.id = e.task_id
     WHERE x.board_id = $1`,
    [sprintId],
  );
  const sprintEntries = Number(rows[0]!.entries);
  expect(sprintEntries).toBeGreaterThan(0);
  const read = await tableRowsReadBy(t.db, 'time_entries', () =>
    get(`/boards/${sprintId}/capacity`, 'member'),
  );
  print(`\nCapacidade read ${read} time entries; the sprint's tasks have ${sprintEntries}.`);
  // Before: all 157,000, hashed, for each of the two sums (the pool and the work no one has).
  // Now each sum reads the sprint's entries through an index, once per task or per task and
  // person. PostgreSQL 17 reports each loop's rows rounded to a whole number, so over thousands
  // of loops the count is off by up to half a row a loop, either way: 7,409 on a developer
  // machine, 10,770 on GitHub's runner, for the same 5,116 entries (2026-12-13). Three times the
  // sprint's entries stays above that rounding and far below a read of every entry.
  expect(read).toBeLessThanOrEqual(3 * sprintEntries);
});
