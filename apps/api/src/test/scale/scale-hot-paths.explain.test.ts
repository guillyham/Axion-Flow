// The plans of the queries the scale simulation found slow (docs/reports/2026-12-03-scale-simulation.md),
// on a company of 12,000 tasks from the scale generator. Each test runs the real code, records the
// statements it sends, and checks with EXPLAIN (ANALYZE) how many rows of `tasks` PostgreSQL read
// for them: a check of one task or a page of notifications must read a handful of tasks, never
// every task the person sees, which is what made them cost hundreds of milliseconds at scale.
import { canSee, canSeeTask, type Db } from '@rr/db';
import type { Actor } from '@rr/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { userActor } from '../../commands/users.js';
import { activityBy } from '../../company-lists/work-totals.js';
import { boardTimeTotalsQuery } from '../../routes/board-time.js';
import { notificationPageQuery, unreadCountQuery } from '../../routes/notifications.js';
import { taskPageQuery } from '../../routes/task-queries.js';
import { buildTestApp, loginAs, type TestApp } from '../helpers.js';
import { tableRowsReadBy } from '../plan-reads.js';
import { generateScaleData, type ScaleWorld } from './scale-data.js';
import type { ScaleSizes } from './scale-sizes.js';

/** Big enough that reading every visible task shows (thousands of rows), quick enough to build. */
const PLAN_SCALE: ScaleSizes = {
  people: 60,
  teams: 8,
  boards: 30,
  tasks: 12_000,
  largeBoardTasks: [6_000],
  sprintBoards: 2,
  sprintBoardTasks: 800,
  tags: 10,
  taskTypes: 4,
  clients: 4,
  projects: 10,
  commentsPerTask: 0.5,
  timeEntriesPerTask: 1,
  followersPerTask: 0.3,
  tagsPerTask: 0.5,
  notificationsPerPerson: 60,
  historyYears: 1,
};

let t: TestApp;
let world: ScaleWorld;
let member: Actor;

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, PLAN_SCALE);
  const persona = world.personas.member;
  member = userActor({ id: persona.id, companyId: world.companyId, role: 'member' });
}, 300_000);
afterAll(async () => t?.close());

type Statement = { text: string; values: unknown[] };

/** The statements `action` sends to PostgreSQL, in order. */
async function statementsOf(db: Db, action: () => Promise<unknown>): Promise<Statement[]> {
  const client = db.$client;
  const original = client.query.bind(client);
  const recorded: Statement[] = [];
  client.query = ((config: unknown, values?: unknown[]) => {
    if (typeof config === 'string') recorded.push({ text: config, values: values ?? [] });
    else if (config && typeof config === 'object' && 'text' in config)
      recorded.push({
        text: String((config as { text: string }).text),
        values: (config as { values?: unknown[] }).values ?? values ?? [],
      });
    return original(config as never, values as never);
  }) as typeof client.query;
  try {
    await action();
  } finally {
    client.query = original;
  }
  return recorded;
}

type PlanNode = {
  'Relation Name'?: string;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  Plans?: PlanNode[];
};

/** Rows PostgreSQL read from `tasks` in this plan, all scans of it and all their loops. */
function taskRowsRead(node: PlanNode): number {
  const own =
    node['Relation Name'] === 'tasks'
      ? (node['Actual Rows'] ?? 0) * (node['Actual Loops'] ?? 1)
      : 0;
  return own + (node.Plans ?? []).reduce((sum, child) => sum + taskRowsRead(child), 0);
}

/** Rows of `tasks` read by the statements `action` sends, all of them together. */
async function taskRowsReadBy(action: () => Promise<unknown>): Promise<number> {
  const statements = await statementsOf(t.db, action);
  let total = 0;
  for (const statement of statements) {
    if (!/^\s*select/i.test(statement.text)) continue;
    const { rows } = await t.db.$client.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${statement.text}`,
      statement.values,
    );
    total += taskRowsRead(rows[0]!['QUERY PLAN'][0].Plan);
  }
  return total;
}

/** A task of the largest board, which the member's team sees. */
async function someTaskId(): Promise<string> {
  const { rows } = await t.db.$client.query<{ id: string }>(
    `SELECT id FROM tasks WHERE board_id = $1 ORDER BY number DESC LIMIT 1`,
    [world.boards[0]!.id],
  );
  return rows[0]!.id;
}

test('checking one task reads that task, not every task the person sees', async () => {
  const taskId = await someTaskId();
  expect(await canSeeTask(t.db, member, taskId)).toBe(true);
  // Before: every task the member sees, built as a list to look one up.
  expect(await taskRowsReadBy(() => canSeeTask(t.db, member, taskId))).toBeLessThanOrEqual(5);
});

test('checking one comment reads its task alone', async () => {
  const { rows } = await t.db.$client.query<{ id: string }>(
    `SELECT c.id FROM task_comments c JOIN tasks t ON t.id = c.task_id
     WHERE t.board_id = $1 LIMIT 1`,
    [world.boards[0]!.id],
  );
  const commentId = rows[0]!.id;
  expect(await canSee('comment', t.db, member, commentId)).toBe(true);
  expect(
    await taskRowsReadBy(() => canSee('comment', t.db, member, commentId)),
  ).toBeLessThanOrEqual(5);
});

test('a page of notifications reads the tasks of that page, not all visible tasks', async () => {
  const page = { limit: 30, unreadOnly: false, beforeId: null };
  expect((await notificationPageQuery(t.db, member, page)).length).toBeGreaterThan(0);
  const read = await taskRowsReadBy(async () => {
    await notificationPageQuery(t.db, member, page);
    await unreadCountQuery(t.db, member);
  });
  // A page of 31 plus the unread ones, each checked once: the member has 60 notifications.
  expect(read).toBeLessThanOrEqual(PLAN_SCALE.notificationsPerPerson + 31);
});

test("a board's time is added up in PostgreSQL, one row per task, over that board only", async () => {
  const board = world.boards[0]!;
  const totals = await boardTimeTotalsQuery(t.db, member, board.id);
  const { rows } = await t.db.$client.query<{ tasks_with_time: string; seconds: string }>(
    `SELECT count(DISTINCT e.task_id) AS tasks_with_time,
            coalesce(sum(e.duration_seconds) FILTER (WHERE e.ended_at IS NOT NULL OR e.source <> 'timer'), 0) AS seconds
     FROM time_entries e JOIN tasks t ON t.id = e.task_id WHERE t.board_id = $1`,
    [board.id],
  );
  expect(totals.length).toBe(Number(rows[0]!.tasks_with_time));
  expect(totals.reduce((sum, row) => sum + row.workedSeconds, 0)).toBe(Number(rows[0]!.seconds));
  // Each entry's task once, and nothing of the company's other boards.
  const read = await taskRowsReadBy(() => boardTimeTotalsQuery(t.db, member, board.id));
  expect(read).toBeLessThanOrEqual(board.taskCount);
});

test('the board time route answers in a few statements, whatever the board size', async () => {
  const cookie = await loginAs(t.app, world.personas.member);
  const statements = await statementsOf(t.db, async () => {
    const response = await t.app.inject({
      method: 'GET',
      url: `/api/v1/boards/${world.boards[0]!.id}/time`,
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
  });
  // Before, the entries came back one row each, with every task id of the board as a bind
  // parameter: more than 65,535 tasks made PostgreSQL refuse the statement.
  for (const statement of statements) expect(statement.values.length).toBeLessThan(50);
});

test("Eu's list reads the person's assigned tasks, not every task of the company", async () => {
  const { rows } = await t.db.$client.query<{ assigned: string }>(
    `SELECT count(*) AS assigned FROM task_assignees WHERE user_id = $1`,
    [world.personas.member.id],
  );
  const page = {
    limit: 50,
    cursor: null,
    order: 'position' as const,
    filters: { assignedTo: world.personas.member.id, stageKind: 'open' as const },
  };
  expect((await taskPageQuery(t.db, member, page)).length).toBeGreaterThan(0);
  // Before: a scan of every task the member sees (8,000 here), each id hashed through rr_ci.
  // Rows of the table only: the open ones are told apart in an index first (migration 0010),
  // whose lookups are not reads of the tasks (eu-lists.explain.regression.test.ts).
  const read = await tableRowsReadBy(t.db, 'tasks', () => taskPageQuery(t.db, member, page));
  expect(read).toBeLessThanOrEqual(Number(rows[0]!.assigned));
});

type ScanNode = PlanNode & { 'Rows Removed by Filter'?: number; Plans?: ScanNode[] };

/**
 * Rows of `table` PostgreSQL looked at in this plan: those it kept and those a filter threw away,
 * all scans and loops. A filter that hashes every task of the company shows here, not in
 * `taskRowsRead`.
 */
function rowsScanned(node: ScanNode, table: string): number {
  const loops = node['Actual Loops'] ?? 1;
  const own =
    node['Relation Name'] === table
      ? ((node['Actual Rows'] ?? 0) + (node['Rows Removed by Filter'] ?? 0)) * loops
      : 0;
  return own + (node.Plans ?? []).reduce((sum, child) => sum + rowsScanned(child, table), 0);
}

/** Each read statement `action` sends, with the rows of `table` it looked at, kept or thrown away. */
async function rowsScannedBy(
  action: () => Promise<unknown>,
  table = 'tasks',
): Promise<{ text: string; rows: number }[]> {
  const statements = await statementsOf(t.db, action);
  const perStatement: { text: string; rows: number }[] = [];
  for (const statement of statements) {
    if (!/^\s*(select|with)/i.test(statement.text)) continue;
    const { rows } = await t.db.$client.query<{ 'QUERY PLAN': [{ Plan: ScanNode }] }>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${statement.text}`,
      statement.values,
    );
    perStatement.push({
      text: statement.text,
      rows: rowsScanned(rows[0]!['QUERY PLAN'][0].Plan, table),
    });
  }
  return perStatement;
}

/** The statements of one request a persona sends, with the rows of `table` each looked at. */
async function rowsScannedByRequest(
  persona: keyof ScaleWorld['personas'],
  request: { method: 'GET' | 'POST'; url: string; payload?: object },
  table = 'tasks',
) {
  const cookie = await loginAs(t.app, world.personas[persona]);
  return rowsScannedBy(async () => {
    const response = await t.app.inject({
      method: request.method,
      url: `/api/v1${request.url}`,
      headers: { cookie },
      ...(request.payload ? { payload: request.payload } : {}),
    });
    expect(response.statusCode, response.body).toBe(200);
  }, table);
}

const totalRows = (statements: { rows: number }[]) =>
  statements.reduce((sum, statement) => sum + statement.rows, 0);

test('the filter choices read the tasks they cover once, not once per field', async () => {
  const scanned = await rowsScannedByRequest('member', {
    method: 'GET',
    url: '/tasks/filter-options',
  });
  // Before: one scan per field, ten of them; now at most one look at each task of the company.
  expect(totalRows(scanned)).toBeLessThanOrEqual(PLAN_SCALE.tasks);
});

test("an administrator's filter choices look each choice up, not every task of the company", async () => {
  const scanned = await rowsScannedByRequest('admin', {
    method: 'GET',
    url: '/tasks/filter-options',
  });
  // Before: every task of the company (12,000 here), aggregated for each field; now about one
  // task for each board, person, tag, type and column that has any.
  expect(totalRows(scanned)).toBeLessThanOrEqual(PLAN_SCALE.tasks / 4);
});

test("Equipes' deliveries of the week read the tasks done this week, not every done task", async () => {
  const { rows } = await t.db.$client.query<{ done: string; this_week: string }>(
    `SELECT count(*) AS done,
            count(*) FILTER (WHERE tasks.entered_stage_at >= now() - interval '8 days') AS this_week
     FROM tasks JOIN board_stages ON board_stages.id = tasks.stage_id
     WHERE board_stages.time_behaviour = 'done'`,
  );
  const thisWeek = Number(rows[0]!.this_week);
  expect(thisWeek).toBeLessThan(Number(rows[0]!.done) / 2);
  const scanned = await rowsScannedByRequest('admin', { method: 'GET', url: '/teams/overview' });
  const deliveries = scanned.filter((statement) =>
    statement.text.includes('"entered_stage_at" >='),
  );
  expect(deliveries).toHaveLength(1);
  // Before: every done task of the company, to test when each was created.
  expect(deliveries[0]!.rows).toBeLessThanOrEqual(thisWeek);
});

test('the hours report finds the running timers without reading every time entry', async () => {
  const { rows } = await t.db.$client.query<{ day: string; entries: string; all_entries: string }>(
    `SELECT to_char(max(worked_on), 'YYYY-MM-DD') AS day,
            (SELECT count(*) FROM time_entries
             WHERE worked_on = (SELECT max(worked_on) FROM time_entries)) AS entries,
            (SELECT count(*) FROM time_entries) AS all_entries
     FROM time_entries`,
  );
  const { day, entries } = rows[0]!;
  const scanned = await rowsScannedByRequest(
    'admin',
    { method: 'POST', url: '/reports/hours', payload: { from: day, to: day } },
    'time_entries',
  );
  // Before: every time entry of the company, to find the few timers still running.
  expect(totalRows(scanned)).toBeLessThanOrEqual(4 * Number(entries) + 100);
  expect(4 * Number(entries) + 100).toBeLessThan(Number(rows[0]!.all_entries));
});

test("the projects' Atividade looks up the tasks of the last days' time, not every task", async () => {
  const { rows } = await t.db.$client.query<{ from_day: string; entries: string }>(
    `SELECT to_char(max_day - 6, 'YYYY-MM-DD') AS from_day,
            (SELECT count(*) FROM time_entries WHERE worked_on >= max_day - 6) AS entries
     FROM (SELECT max(worked_on) AS max_day FROM time_entries) AS last_day`,
  );
  const { from_day: fromDay, entries } = rows[0]!;
  expect(Number(entries)).toBeLessThan(PLAN_SCALE.tasks / 4);
  const activity = activityBy(t.db, member, 'project', fromDay);
  const [scanned] = await rowsScannedBy(() => t.db.select().from(activity));
  // Before: every task the member sees, hashed to match the entries.
  expect(scanned!.rows).toBeLessThanOrEqual(Number(entries));
});

/** The statements one request a persona sends, without their plans. */
async function statementsOfRequest(persona: keyof ScaleWorld['personas'], url: string) {
  const cookie = await loginAs(t.app, world.personas[persona]);
  return statementsOf(t.db, async () => {
    const response = await t.app.inject({
      method: 'GET',
      url: `/api/v1${url}`,
      headers: { cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
  });
}

test("Equipes' sprint bars read each running sprint's work once, not once per participant", async () => {
  const { rows } = await t.db.$client.query<{ sprints: string; participants: string }>(
    `SELECT count(DISTINCT boards.id) AS sprints, count(*) AS participants
     FROM boards JOIN sprint_participants ON sprint_participants.board_id = boards.id
     WHERE boards.is_sprint AND current_date BETWEEN boards.sprint_starts_on AND boards.sprint_ends_on`,
  );
  const runningSprints = Number(rows[0]!.sprints);
  expect(Number(rows[0]!.participants)).toBeGreaterThan(runningSprints);
  const statements = await statementsOfRequest('admin', '/teams/overview');
  const sprintLoads = statements.filter((statement) =>
    statement.text.includes('"time_entries"."worked_on" >= greatest('),
  );
  // Before: one statement for each participant of a running sprint.
  expect(sprintLoads.length).toBeGreaterThan(0);
  expect(sprintLoads.length).toBeLessThanOrEqual(runningSprints);
});

test("Equipes' week bars add up each person's estimates, not list every open task", async () => {
  const statements = await statementsOfRequest('admin', '/teams/overview');
  const weekLoads = statements.filter(
    (statement) =>
      statement.text.includes('"board_stages"."time_behaviour" <>') &&
      statement.text.includes('"estimate_minutes"') &&
      !statement.text.includes('sprint_starts_on'),
  );
  expect(weekLoads).toHaveLength(1);
  const { rowCount } = await t.db.$client.query(weekLoads[0]!.text, weekLoads[0]!.values);
  // Before: a row for every open task of every person, with its time entries added up.
  expect(rowCount).toBeLessThanOrEqual(PLAN_SCALE.people + 5);
});

type PlannedNode = ScanNode & { 'Node Type'?: string; Plans?: PlannedNode[] };

/** How many times this plan reads every row of `table` (a sequential scan). */
function sequentialScansOf(node: PlannedNode, table: string): number {
  const own = node['Node Type'] === 'Seq Scan' && node['Relation Name'] === table ? 1 : 0;
  return own + (node.Plans ?? []).reduce((sum, child) => sum + sequentialScansOf(child, table), 0);
}

/** Each read statement of a persona's request: the `tasks` rows it looked at, and its full scans. */
async function taskReadsOfRequest(persona: keyof ScaleWorld['personas'], url: string) {
  const statements = await statementsOfRequest(persona, url);
  const reads: { text: string; rows: number; sequentialScans: number }[] = [];
  for (const statement of statements) {
    if (!/^\s*(select|with)/i.test(statement.text)) continue;
    const { rows } = await t.db.$client.query<{ 'QUERY PLAN': [{ Plan: PlannedNode }] }>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${statement.text}`,
      statement.values,
    );
    const plan = rows[0]!['QUERY PLAN'][0].Plan;
    reads.push({
      text: statement.text,
      rows: rowsScanned(plan, 'tasks'),
      sequentialScans: sequentialScansOf(plan, 'tasks'),
    });
  }
  return reads;
}

// Owner request 2026-12-09: Equipes took over 2 s per request after the import of 61,000 tasks
// (docs/reports/2026-12-09-teams-load.md). Every count it shows is about open tasks or this week's
// deliveries, yet PostgreSQL could not tell how few tasks are open from the stages alone and read
// every task of the company to find them, once for Capacidade and twice for the tasks.
test.each(['admin', 'member'] as const)(
  "Equipes' Capacidade and tasks, as %s, look at the open tasks and this week's deliveries, never every task",
  async (persona) => {
    const { rows } = await t.db.$client.query<{ open: string; delivered: string }>(
      `SELECT count(*) FILTER (WHERE board_stages.time_behaviour <> 'done') AS open,
              count(*) FILTER (WHERE board_stages.time_behaviour = 'done'
                                 AND tasks.entered_stage_at >= now() - interval '8 days') AS delivered
       FROM tasks JOIN board_stages ON board_stages.id = tasks.stage_id`,
    );
    // An open task can be looked at twice: once to count it, once more for its title in a list.
    const bound = 2 * Number(rows[0]!.open) + Number(rows[0]!.delivered);
    expect(bound).toBeLessThan(PLAN_SCALE.tasks);
    for (const part of ['capacity', 'tasks']) {
      for (const read of await taskReadsOfRequest(persona, `/teams/overview/${part}`)) {
        expect(read.sequentialScans, read.text).toBe(0);
        expect(read.rows, read.text).toBeLessThanOrEqual(bound);
      }
    }
  },
);

test("Equipes finds when each task last moved from an index of the moves, not the task's history", async () => {
  const reads = await statementsOfRequest('admin', '/teams/overview/tasks');
  // The reads of the moves alone: the live feed may read new events by id while the request runs,
  // and its statement names occurred_at too.
  const lastMoves = reads.filter(
    (statement) =>
      statement.text.includes('"occurred_at"') && statement.text.includes("type = 'task.moved'"),
  );
  expect(lastMoves.length).toBeGreaterThan(0);
  for (const statement of lastMoves) {
    const { rows } = await t.db.$client.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN ${statement.text}`,
      statement.values,
    );
    const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
    // Before: each task's whole history (events_entity_seq_idx), its rows read to find the moves.
    expect(plan, statement.text).toContain('Index Only Scan Backward using events_task_moves_idx');
  }
});
