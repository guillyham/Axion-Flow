// Load: Equipes after a big import. The owner's installation, after Runrun.it's 61,000 tasks and
// years of time, answered Equipes' Capacidade and tasks in over 2 s each, its slowest requests
// (2026-12-09). This builds a company like it, made up, with the scale generator: 155 people in 20
// teams, 150 boards with 12 sprints, 61,000 tasks over five years, 155,000 time entries, half a
// million events and four periods of time off a year for everyone. It times the three requests
// Equipes sends, as an administrator, a team manager and a member, against budgets that keep them
// from slowing down again, and prints what it measured (docs/reports/2026-12-09-teams-load.md).
// That the answers did not change: team-overview-answers.regression.test.ts. That no request reads
// every task: scale-hot-paths.explain.test.ts.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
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
// 2026-12-09-teams-load.md: the people in about 3 ms, Capacidade in 60–90, the counts in 30–40,
// the three at once in 70–75, a count's list in 8–25; before, Capacidade took 100–185 and the
// tasks, with their lists, 145–275), so a busy machine passes. Reading every task again is what
// scale-hot-paths.explain.test.ts catches, whatever the machine.
/** The teams and their people: two small queries. */
const PEOPLE_MS = 100;
/** Capacidade: the running sprints' work and the week's open estimates of everyone listed. */
const CAPACITY_MS = 200;
/** The counts: every listed person's open tasks, this week's deliveries and what they are on now. */
const TASKS_MS = 200;
/** The three at once, as the screen sends them. */
const SCREEN_MS = 350;
/** One count's list, when it opens: the longest Abertas, and the longest Entregues. */
const LIST_MS = 100;

let t: TestApp;
let world: ScaleWorld;
const cookies = {} as Record<'admin' | 'manager' | 'member', string>;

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
  await addTimeOff(now);
  await t.db.$client.query('VACUUM (ANALYZE)');
  for (const who of ['admin', 'manager', 'member'] as const)
    cookies[who] = await loginAs(t.app, world.personas[who]);
  // The first request warms the server up (schemas, pool); it is not what is measured.
  await t.app.inject({
    method: 'GET',
    url: '/api/v1/teams/overview/people',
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

describe.each(['admin', 'manager', 'member'] as const)('Equipes, as %s', (who) => {
  test('each request, and the three at once, stay within their budgets', async () => {
    const requests = [
      { path: '/teams/overview/people', budgetMs: PEOPLE_MS },
      { path: '/teams/overview/capacity', budgetMs: CAPACITY_MS },
      { path: '/teams/overview/tasks', budgetMs: TASKS_MS },
    ];
    const rows: { request: string; ms: number; kb: number; budgetMs: number }[] = [];
    for (const { path, budgetMs } of requests) {
      rows.push({ request: `GET ${path}`, budgetMs, ...(await timed(cookies[who], [path])) });
    }
    const screen = await timed(
      cookies[who],
      requests.map((request) => request.path),
    );
    rows.push({ request: 'all three at once', budgetMs: SCREEN_MS, ...screen });

    // A count's tasks come when it opens: the person with the most of each.
    const counts = await t.app.inject({
      method: 'GET',
      url: '/api/v1/teams/overview/tasks',
      headers: { cookie: cookies[who] },
    });
    const people: { userId: string; assignedCount: number; deliveredCount: number }[] =
      counts.json().people;
    for (const [list, countOf] of [
      ['assigned', (person: (typeof people)[number]) => person.assignedCount],
      ['delivered', (person: (typeof people)[number]) => person.deliveredCount],
    ] as const) {
      const longest = people.reduce((most, person) =>
        countOf(person) > countOf(most) ? person : most,
      );
      expect(countOf(longest), list).toBeGreaterThan(0);
      const path = `/teams/overview/people/${longest.userId}/${list}`;
      rows.push({
        request: `GET …/${list} (${countOf(longest)} tasks)`,
        budgetMs: LIST_MS,
        ...(await timed(cookies[who], [path])),
      });
    }

    print(`\n${who}:`);
    for (const row of rows) {
      const ms = `${String(row.ms).padStart(6)} ms`;
      print(
        `  ${row.request.padEnd(32)} ${ms} ${String(row.kb).padStart(6)} KB  (at most ${row.budgetMs} ms)`,
      );
    }
    for (const row of rows) expect(row.ms, row.request).toBeLessThan(row.budgetMs);
  });
});
