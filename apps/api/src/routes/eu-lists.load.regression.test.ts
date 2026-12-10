// Load: Eu › Tarefas para mim at the size of the owner's company after the Runrun.it import
// (2026-12-09: 61,000 tasks and 42,000 comments; most of a second to show 5 open tasks). The scale
// generator builds a made-up company of that size, and an administrator and a member get the
// shape an imported account has: thousands of delivered tasks assigned, created and followed,
// and a handful still open. Each test times the requests Eu sends when it opens, the fastest of
// five through `app.inject`, and prints them with the task rows and pages each one's statements
// touch, so the numbers can be checked again (docs/reports/2026-12-09-eu-load.md). Budgets are
// well above what a developer machine measures, so a busy machine passes and a query that reads
// the person's whole history again does not.
import type { Db } from '@rr/db';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp, type TestUser } from '../test/helpers.js';
import { statementsOf, tableRowsReadBy } from '../test/plan-reads.js';
import { generateScaleData, type ScaleWorld } from '../test/scale/scale-data.js';
import { giveImportedHistory } from '../test/scale/scale-imported-history.js';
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

/** A long-time account after the import: years of delivered tasks, five open. */
const IMPORTED = {
  deliveredAssigned: 6_000,
  openAssigned: 5,
  deliveredCreated: 3_000,
  openCreated: 4,
  deliveredFollowed: 1_500,
  openFollowed: 3,
};

const TRIES = 5;
/**
 * Task rows any one request may read: its few open tasks and their page's lookups. On a quiet
 * machine the whole company fits in memory, so reading the person's 6,000 delivered tasks took
 * only 30 ms here (0.7 s on the busy production server, from disk); the rows read are what tell.
 */
const MAX_TASK_ROWS = 50;
/** One of Eu's lists or badges: a page of a few tasks, or one count. Measured: under 10 ms. */
const QUICK_MS = 150;
/** Everything Eu sends when it opens, at once, as the browser does. Measured: about 50 ms. */
const WHOLE_SCREEN_MS = 600;

let t: TestApp;
let world: ScaleWorld;

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, OWNER_SCALE);
  const { admin, member, manager } = world.personas;
  for (const [person, seesEveryBoard] of [
    [admin, true],
    [member, false],
  ] as const) {
    await giveImportedHistory(
      t.db,
      { id: person.id, companyId: world.companyId, seesEveryBoard },
      manager.id,
      IMPORTED,
    );
  }
}, 1_800_000);
afterAll(async () => t?.close());

/** The requests Eu sends when it opens on Tarefas para mim (apps/web/src/eu). */
function euRequests(personId: string): Record<string, string> {
  const overdue = `..${new Date().toISOString()}`;
  return {
    'Tarefas para mim (cards)': `/tasks/cards?assignedTo=${personId}&stageKind=open&search=&order=due&limit=30`,
    'Tarefas para mim (whole tasks)': `/tasks?assignedTo=${personId}&stageKind=open&search=&order=due&limit=30`,
    'badge: para mim': `/tasks/count?assignedTo=${personId}&stageKind=open`,
    'badge: que criei': `/tasks/count?createdBy=${personId}&stageKind=open`,
    'badge: que sigo': `/tasks/count?followedBy=${personId}&stageKind=open`,
    'badge: atrasadas': `/tasks/count?assignedTo=${personId}&stageKind=open&due=${overdue}`,
    'running timer': '/me/timer',
    'task types': '/task-types',
    priorities: '/me/task-priorities',
  };
}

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

describe.each(['admin', 'member'] as const)(
  'Eu opening, as %s with an imported history',
  (name) => {
    let person: TestUser;
    let cookie: string;
    beforeAll(async () => {
      person = world.personas[name];
      cookie = await loginAs(t.app, person);
    });

    test('each list and badge answers quickly, reading only the open tasks', async () => {
      const report: string[] = [];
      for (const [label, url] of Object.entries(euRequests(person.id))) {
        const ms = await timeOf(() => get(cookie, url));
        const rows = await tableRowsReadBy(t.db, 'tasks', () => get(cookie, url));
        const pages = await pagesTouchedBy(t.db, () => get(cookie, url));
        report.push(`${label}: ${ms} ms, ${rows} task rows, ${pages} pages`);
        expect(ms, label).toBeLessThanOrEqual(QUICK_MS);
        expect(rows, label).toBeLessThanOrEqual(MAX_TASK_ROWS);
      }
      print(`Eu as ${name}:\n  ${report.join('\n  ')}`);
    });

    test('everything Eu sends when it opens answers together quickly', async () => {
      const urls = Object.values(euRequests(person.id)).filter((url) => !url.startsWith('/tasks?'));
      const ms = await timeOf(async () => {
        await Promise.all(urls.map((url) => get(cookie, url)));
      });
      print(`Eu as ${name}, all ${urls.length} requests at once: ${ms} ms`);
      expect(ms).toBeLessThanOrEqual(WHOLE_SCREEN_MS);
    });
  },
);
