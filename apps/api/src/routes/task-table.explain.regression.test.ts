// Regression (owner, 2026-12-10, docs/reports/2026-12-10-tasks-list-load.md): Empresa › Tarefas
// was slow to show its list. For anyone but an administrator every page and its count read all the
// tasks the person sees from the tasks table (wide rows, descriptions included), sorting by title
// or by project read the whole table for everyone, and the tasks a person follows were searched
// from end to end for every task of the company their boards did not show (0.4 s for 300 follows).
// Now the pages and counts are read from indexes, the visibility lists are hashed sets
// (`visibleTasksForScans`), and the most active tasks are found from the last days' time.
//
// Each test sends what the screen sends and checks with EXPLAIN (ANALYZE) the statements behind
// it: how many rows of `tasks` they read, and that no plan searches an id list row by row.
import type { Db } from '@rr/db';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { statementsOf, tableRowsReadBy } from '../test/plan-reads.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import type { ScaleSizes } from '../test/scale/scale-sizes.js';

/** A small company, quick to build, where reading every task shows as thousands of rows. */
const SIZES: ScaleSizes = {
  people: 30,
  teams: 6,
  boards: 24,
  tasks: 10_000,
  largeBoardTasks: [5_000],
  sprintBoards: 2,
  sprintBoardTasks: 600,
  tags: 8,
  taskTypes: 4,
  clients: 3,
  projects: 8,
  commentsPerTask: 0.3,
  timeEntriesPerTask: 0.5,
  followersPerTask: 0.2,
  tagsPerTask: 0.3,
  notificationsPerPerson: 10,
  historyYears: 2,
};

const PAGE_SIZE = 30;

let t: TestApp;
let world: ScaleWorld;
/**
 * Tasks with time in the last days, which the most-active-first order looks up one by one. A
 * generated company works on a few dozen of them a week, as a real one does.
 */
let recentlyWorkedTasks: number;

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, SIZES);
  const { rows } = await t.db.$client.query<{ count: string }>(
    `SELECT count(DISTINCT task_id) AS count FROM time_entries WHERE worked_on >= current_date - 8`,
  );
  recentlyWorkedTasks = Number(rows[0]!.count);
}, 300_000);
afterAll(async () => t?.close());

const encoded = (value: object) => encodeURIComponent(JSON.stringify(value));
const table = (query: string) => `/tasks/table?pageSize=${PAGE_SIZE}&${query}`;
const choices = (tableFilter: string) =>
  `/tasks/filter-options?scope=${encoded({})}&filters=${encoded({})}&tableFilter=${tableFilter}&subtasks=all`;

/** What Empresa › Tarefas sends: on opening, on a page, a filter or a sort, and for Filtros. */
const REQUESTS: Record<string, string> = {
  opening: table('sort=activity&direction=desc'),
  'page 2': table('sort=activity&direction=desc&page=2'),
  'least active first': table('sort=activity&direction=asc'),
  open: table('filter=open&sort=activity&direction=desc'),
  delivered: table('filter=delivered&sort=activity&direction=desc'),
  'by number': table('sort=number&direction=desc'),
  'by title': table('sort=title&direction=asc'),
  'by urgency': table('sort=isUrgent&direction=desc'),
  'by stage': table('sort=stage&direction=asc'),
  'by project': table('sort=project&direction=asc'),
  'by client': table('sort=client&direction=desc'),
  'by main task': table('sort=mainTask&direction=desc'),
  'by progress': table('sort=progress&direction=desc'),
  'filter choices': choices('all'),
  'filter choices of the open tasks': choices('open'),
};

type PlanNode = { 'Relation Name'?: string; Filter?: string; Plans?: PlanNode[] };

/** Filters on `tasks` that search an id list from end to end for every row they look at. */
function rowByRowListSearches(node: PlanNode): string[] {
  const own =
    node['Relation Name'] === 'tasks' && /= ANY \(\(InitPlan/.test(node.Filter ?? '')
      ? [node.Filter!]
      : [];
  return [...own, ...(node.Plans ?? []).flatMap(rowByRowListSearches)];
}

async function listSearchesOf(db: Db, action: () => Promise<unknown>): Promise<string[]> {
  const found: string[] = [];
  for (const statement of await statementsOf(db, action)) {
    if (!/^\s*(select|with)/i.test(statement.text)) continue;
    const { rows } = await db.$client.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
      `EXPLAIN (FORMAT JSON) ${statement.text}`,
      statement.values,
    );
    found.push(...rowByRowListSearches(rows[0]!['QUERY PLAN'][0].Plan));
  }
  return found;
}

describe.each(['admin', 'manager', 'member', 'guest', 'follower'] as const)('as %s', (name) => {
  let cookie: string;
  beforeAll(async () => {
    cookie = await loginAs(t.app, world.personas[name]);
  });
  const get = async (url: string) => {
    const response = await t.app.inject({
      method: 'GET',
      url: `/api/v1${url}`,
      headers: { cookie },
    });
    expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
  };

  test.each(Object.entries(REQUESTS))(
    '%s reads a page of tasks, never every task the person sees',
    async (_label, url) => {
      const rows = await tableRowsReadBy(t.db, 'tasks', () => get(url));

      // Before: every task the person sees, twice (the page and its count), or the whole table.
      expect(rows).toBeLessThanOrEqual(recentlyWorkedTasks + 3 * PAGE_SIZE);
    },
  );

  test.each(Object.entries(REQUESTS))(
    '%s checks visibility through hashed sets, not lists searched row by row',
    async (_label, url) => {
      expect(await listSearchesOf(t.db, () => get(url))).toEqual([]);
    },
  );
});
