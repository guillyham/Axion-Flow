// Load: Empresa › Todos os projetos and Todos os clientes after a big import. The owner's
// installation (760 projects, about 61,000 tasks, years of time) took long to show both lists
// (owner, 2026-12-10). This builds a
// company like it, made up, with the scale generator: 760 projects on 190 clients, a few of them
// holding thousands of tasks and most a few dozen, a third closed, 61,000 tasks over five years and
// 155,000 time entries. It times what the screen sends, as an administrator, a team manager and a
// member, against budgets that keep it from slowing down again, and prints what it measured
// (docs/reports/2026-12-10-projects-load.md). That the answers did not change: the `totals=without`
// tests in project-pages.test.ts, the client tests in company-lists.test.ts, and the report's
// before/after comparison on this data.
import { userActor } from '../commands/users.js';
import { clientSummaries } from '../company-lists/client-summaries.js';
import { totalsOfGroups } from '../company-lists/work-totals.js';
import { projectSummaries } from '../projects/project-summaries.js';
import { clientSummaryQuery, projectSummaryQuery } from '@rr/shared';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { tableRowsReadBy } from '../test/plan-reads.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import type { ScaleSizes } from '../test/scale/scale-sizes.js';

/** About the owner's installation after the import, every part made up. */
const IMPORT_SCALE: ScaleSizes = {
  people: 150,
  teams: 20,
  boards: 150,
  tasks: 61_000,
  largeBoardTasks: [20_000, 8_000],
  sprintBoards: 12,
  sprintBoardTasks: 1_200,
  tags: 40,
  taskTypes: 10,
  clients: 190,
  projects: 760,
  commentsPerTask: 0.7,
  timeEntriesPerTask: 3,
  followersPerTask: 0.3,
  tagsPerTask: 0.5,
  notificationsPerPerson: 40,
  historyYears: 5,
};
const TRIES = 5;

// Budgets, in milliseconds, well above what a developer machine measures (docs/reports/
// 2026-12-10-projects-load.md: what the screen sends in 40–60 ms; before, 195–240, most of it
// adding up every task of the page's projects for totals the default columns do not show). A list
// with a total column still adds them up: 140–150 ms, sorted by one 240–310. Todos os clientes
// shows its totals by default: 100–130 ms a page (before migration 0012, 190–240), sorted by a
// total 160–230 (before, 285–400). Reading the page's tasks, or their rows, again is what the plan
// tests below catch, whatever the machine.
/** The page as the screen asks for it with the default columns (no totals). */
const SCREEN_MS = 200;
/** The page with every row's totals, when a total column is shown. */
const WITH_TOTALS_MS = 800;
/** Todos os clientes' page: its default columns show every client's totals. */
const CLIENTS_PAGE_MS = 600;
/** Sorted by a total, which adds up every task of the company. */
const SORTED_BY_TOTAL_MS = 1_000;

let t: TestApp;
let world: ScaleWorld;
const cookies = {} as Record<'admin' | 'manager' | 'member', string>;

/**
 * A long tail, as real projects have it: the generator spreads tasks evenly over the projects, so
 * each project's tasks are given again by a power law (the first holds about 4,500, most a few
 * dozen); and every third project is closed.
 */
async function shapeLikeRealProjects() {
  await t.db.$client.query(
    `UPDATE tasks SET project_id = p.id
     FROM projects p
     WHERE tasks.project_id IS NOT NULL AND p.company_id = tasks.company_id
       AND p.name = 'Projeto ' || (1 + floor($1 * power(
             ('x' || substr(md5('p' || tasks.number), 1, 8))::bit(32)::bigint / 4294967296.0, 3)))::int`,
    [IMPORT_SCALE.projects],
  );
  await t.db.$client.query(
    `UPDATE projects SET is_closed = true, closed_at = created_at + interval '400 days'
     WHERE substr(name, 9)::int % 3 = 0`,
  );
}

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, IMPORT_SCALE, { now: new Date() });
  await shapeLikeRealProjects();
  await t.db.$client.query('VACUUM (ANALYZE)');
  for (const who of ['admin', 'manager', 'member'] as const)
    cookies[who] = await loginAs(t.app, world.personas[who]);
  // The first request warms the server up (schemas, pool); it is not what is measured.
  await t.app.inject({
    method: 'GET',
    url: '/api/v1/projects/summaries',
    headers: { cookie: cookies.admin },
  });
}, 1_800_000);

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

/** The fastest of TRIES, and the body's size. */
async function timed(cookie: string, path: string) {
  let fastest = Number.POSITIVE_INFINITY;
  let bytes = 0;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const startedAt = performance.now();
    const res = await t.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
    fastest = Math.min(fastest, performance.now() - startedAt);
    expect(res.statusCode, res.body).toBe(200);
    bytes = res.rawPayload.length;
  }
  return { ms: Math.round(fastest), kb: Math.round(bytes / 1024) };
}

describe.each(['admin', 'manager', 'member'] as const)('Todos os projetos, as %s', (who) => {
  test('each page stays within its budget', async () => {
    const requests = [
      { path: '/projects/summaries?totals=without', budgetMs: SCREEN_MS },
      { path: '/projects/summaries?totals=without&page=10', budgetMs: SCREEN_MS },
      { path: '/projects/summaries?totals=without&filter=open', budgetMs: SCREEN_MS },
      { path: '/projects/summaries?totals=without&sort=isOpen', budgetMs: SCREEN_MS },
      { path: '/projects/summaries', budgetMs: WITH_TOTALS_MS },
      { path: '/projects/summaries?sort=hoursProgress', budgetMs: SORTED_BY_TOTAL_MS },
    ];
    const rows: { request: string; ms: number; kb: number; budgetMs: number }[] = [];
    for (const { path, budgetMs } of requests) {
      rows.push({ request: `GET ${path}`, budgetMs, ...(await timed(cookies[who], path)) });
    }

    print(`\n${who}:`);
    for (const row of rows) {
      const ms = `${String(row.ms).padStart(6)} ms`;
      print(
        `  ${row.request.padEnd(52)} ${ms} ${String(row.kb).padStart(5)} KB  (at most ${row.budgetMs} ms)`,
      );
    }
    for (const row of rows) expect(row.ms, row.request).toBeLessThan(row.budgetMs);
  });
});

describe.each(['admin', 'manager', 'member'] as const)('Todos os clientes, as %s', (who) => {
  test('each page stays within its budget', async () => {
    const requests = [
      { path: '/clients/summaries', budgetMs: CLIENTS_PAGE_MS },
      { path: '/clients/summaries?page=5', budgetMs: CLIENTS_PAGE_MS },
      { path: '/clients/summaries?filter=active', budgetMs: CLIENTS_PAGE_MS },
      { path: '/clients/summaries?sort=name&direction=asc', budgetMs: CLIENTS_PAGE_MS },
      { path: '/clients/summaries?sort=remainingHours', budgetMs: SORTED_BY_TOTAL_MS },
      { path: '/clients/summaries?sort=totalTasks', budgetMs: SORTED_BY_TOTAL_MS },
    ];
    const rows: { request: string; ms: number; kb: number; budgetMs: number }[] = [];
    for (const { path, budgetMs } of requests) {
      rows.push({ request: `GET ${path}`, budgetMs, ...(await timed(cookies[who], path)) });
    }

    print(`
${who}, clients:`);
    for (const row of rows) {
      const ms = `${String(row.ms).padStart(6)} ms`;
      print(
        `  ${row.request.padEnd(52)} ${ms} ${String(row.kb).padStart(5)} KB  (at most ${row.budgetMs} ms)`,
      );
    }
    for (const row of rows) expect(row.ms, row.request).toBeLessThan(row.budgetMs);
  });
});

test.each(['admin', 'member'] as const)(
  "Todos os clientes adds up its page's tasks from an index, not from the tasks' rows, as %s",
  async (who) => {
    const persona = world.personas[who];
    const actor = userActor({ id: persona.id, companyId: world.companyId, role: who });
    const now = new Date();
    // The clients with the most tasks: their totals are the most to add up.
    const busiest = await clientSummaries(
      t.db,
      actor,
      clientSummaryQuery.parse({ sort: 'totalTasks' }),
      'America/Sao_Paulo',
      now,
    );
    const clientIds = busiest.items.map((client) => client.id);

    const read = await tableRowsReadBy(t.db, 'tasks', () =>
      totalsOfGroups(t.db, actor, 'client', clientIds, []),
    );

    // Before migration 0012 the busiest page read about 16,000 tasks' rows (a member's, 31,000),
    // scattered over the whole table, for their project, stage and estimate.
    expect(read).toBe(0);
  },
);

test("the screen's page reads one task per entry of Atividade's days, not the page's tasks", async () => {
  const persona = world.personas.admin;
  const admin = userActor({ id: persona.id, companyId: world.companyId, role: 'admin' });
  const { rows } = await t.db.$client.query<{ entries: string }>(
    `SELECT count(*) AS entries FROM time_entries WHERE worked_on >= current_date - 7`,
  );
  const query = projectSummaryQuery.parse({ totals: 'without' });

  const read = await tableRowsReadBy(t.db, 'tasks', () =>
    projectSummaries(t.db, admin, query, 'America/Sao_Paulo', new Date()),
  );

  // The page's order and its days each look up the task of every entry of the last 7 days. Before,
  // the page's totals also read all of its projects' tasks (12,600 for the busiest 24).
  expect(read).toBeLessThanOrEqual(2 * Number(rows[0]!.entries) + 100);
});
