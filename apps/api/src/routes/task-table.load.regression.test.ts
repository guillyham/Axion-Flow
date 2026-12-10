// Load: Empresa › Tarefas at the size of the owner's company after the Runrun.it import
// (2026-12-10: 61,000 tasks; slow to show the list itself, its filter choices up to 1.4 s on the
// production server). The scale generator builds a made-up company of that size. Each test times
// the requests the screen sends, the fastest of five through `app.inject`, and prints them with
// the task rows and pages their statements touch, so the numbers can be checked again
// (docs/reports/2026-12-10-tasks-list-load.md). Budgets are well above what a developer machine
// measures, so a busy machine passes; the task rows are what tell: before, a member's page read
// the 78,000 rows of every task they see (twice: the page and its count).
import type { Db } from '@rr/db';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { statementsOf, tableRowsReadBy } from '../test/plan-reads.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import type { ScaleSizes } from '../test/scale/scale-sizes.js';

/** The owner's company after the import: 61,000 tasks, about 42,000 comments. */
const OWNER_SCALE: ScaleSizes = {
  people: 80,
  teams: 12,
  boards: 120,
  tasks: 61_000,
  largeBoardTasks: [20_000],
  sprintBoards: 10,
  sprintBoardTasks: 800,
  tags: 40,
  taskTypes: 12,
  clients: 20,
  projects: 80,
  commentsPerTask: 0.7,
  timeEntriesPerTask: 1.5,
  followersPerTask: 0.5,
  tagsPerTask: 0.8,
  notificationsPerPerson: 50,
  historyYears: 3,
};

const PAGE_SIZE = 30;
const TRIES = 5;
/**
 * One request of the screen. Measured on a developer machine: 11 to 230 ms (Filtros the slowest),
 * where PostgreSQL on Windows starting a parallel worker costs about 0.2 s of that (a millisecond
 * on Linux).
 */
const REQUEST_MS = 1_000;
/**
 * What the screen sends when it opens, at once, as the browser does: the page and Filtros.
 * Measured: 42 to 263 ms.
 */
const OPENING_MS = 1_500;

let t: TestApp;
let world: ScaleWorld;
/** Tasks with time in the last days, which the most-active-first order looks up one by one. */
let recentlyWorkedTasks: number;

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, OWNER_SCALE);
  const { rows } = await t.db.$client.query<{ count: string }>(
    `SELECT count(DISTINCT task_id) AS count FROM time_entries WHERE worked_on >= current_date - 8`,
  );
  recentlyWorkedTasks = Number(rows[0]!.count);
}, 1_800_000);
afterAll(async () => t?.close());

const encoded = (value: object) => encodeURIComponent(JSON.stringify(value));
const table = (query: string) => `/tasks/table?pageSize=${PAGE_SIZE}&${query}`;
const choices = (tableFilter: string) =>
  `/tasks/filter-options?scope=${encoded({})}&filters=${encoded({})}&tableFilter=${tableFilter}&subtasks=all`;

/** What Empresa › Tarefas sends (apps/web/src/task-table): opening, paging, filtering, sorting. */
const REQUESTS: Record<string, string> = {
  'opening: the page': table('sort=activity&direction=desc'),
  'opening: Filtros': choices('all'),
  'page 2': table('sort=activity&direction=desc&page=2'),
  'Em aberto': table('filter=open&sort=activity&direction=desc'),
  'Em aberto: Filtros': choices('open'),
  Entregues: table('filter=delivered&sort=activity&direction=desc'),
  'by number': table('sort=number&direction=desc'),
  'by title': table('sort=title&direction=asc'),
  'by progress': table('sort=progress&direction=desc'),
};

/**
 * Prints a measurement. Straight to stdout: Vitest's worker threads drop `console.log` here, and
 * the numbers are what this file is for.
 */
function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function timeOf(action: () => Promise<void>): Promise<number> {
  let fastest = Infinity;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const started = performance.now();
    await action();
    fastest = Math.min(fastest, performance.now() - started);
  }
  return Math.round(fastest);
}

async function get(cookie: string, url: string): Promise<void> {
  const response = await t.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { cookie } });
  expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
}

type BufferNode = { 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number };

/** Pages of the database the read statements `action` sends touch, from memory or disk. */
async function pagesTouchedBy(db: Db, action: () => Promise<unknown>): Promise<number> {
  let pages = 0;
  for (const statement of await statementsOf(db, action)) {
    if (!/^\s*(select|with)/i.test(statement.text)) continue;
    const { rows } = await db.$client.query<{ 'QUERY PLAN': [{ Plan: BufferNode }] }>(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.text}`,
      statement.values,
    );
    const plan = rows[0]!['QUERY PLAN'][0].Plan;
    pages += (plan['Shared Hit Blocks'] ?? 0) + (plan['Shared Read Blocks'] ?? 0);
  }
  return pages;
}

describe.each(['admin', 'manager', 'member', 'follower'] as const)(
  'Empresa › Tarefas at 61,000 tasks, as %s',
  (name) => {
    let cookie: string;
    beforeAll(async () => {
      cookie = await loginAs(t.app, world.personas[name]);
    });

    test('each request answers quickly, reading a page of tasks', async () => {
      const report: string[] = [];
      for (const [label, url] of Object.entries(REQUESTS)) {
        const ms = await timeOf(() => get(cookie, url));
        const rows = await tableRowsReadBy(t.db, 'tasks', () => get(cookie, url));
        const pages = await pagesTouchedBy(t.db, () => get(cookie, url));
        report.push(`${label}: ${ms} ms, ${rows} task rows, ${pages} pages`);
        expect(ms, label).toBeLessThanOrEqual(REQUEST_MS);
        expect(rows, label).toBeLessThanOrEqual(recentlyWorkedTasks + 3 * PAGE_SIZE);
      }
      print(`Empresa › Tarefas as ${name}:\n  ${report.join('\n  ')}`);
    });

    test('the page and Filtros, sent together on opening, answer quickly', async () => {
      const opening = [REQUESTS['opening: the page']!, REQUESTS['opening: Filtros']!];
      const ms = await timeOf(async () => {
        await Promise.all(opening.map((url) => get(cookie, url)));
      });
      print(`Empresa › Tarefas as ${name}, opening: ${ms} ms`);
      expect(ms).toBeLessThanOrEqual(OPENING_MS);
    });
  },
);
