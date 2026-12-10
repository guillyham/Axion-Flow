// The plan of Configurações › Log de atividades. Production has 291,000 events, almost all of them
// task work the log leaves out (created, moved, edited, comments, time). Each test sends the
// request the screen sends, records its statements and checks with EXPLAIN (ANALYZE) how many rows
// of `events` they read: the log's own events, found in `events_activity_log_idx` (migration
// 0018), never every event of the company.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { isLiveFeedRead, tableRowsReadBy } from '../test/plan-reads.js';

/** Enough task work that reading it shows, few enough to load in seconds. */
const TASK_EVENTS = 60_000;
/** The administrative events among them: what the log lists. */
const LOG_EVENTS = 300;
/**
 * The most a request may read: the log's events once for the page, once for the total (which looks
 * at who wrote each, to leave the import out) and once for the names of what they are about.
 */
const MOST_READ = 3 * LOG_EVENTS;

let t: TestApp;
let admin: TestUser;
let cookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
  cookie = await loginAs(t.app, admin);
  await taskWorkOfTheCompany();
  await administrativeEvents();
  await t.db.execute(sql`VACUUM ANALYZE events`);
}, 180_000);
afterAll(async () => t?.close());

// Both kinds go in straight through SQL, already dispatched, as old events are. The live feed
// still reads them in the background; its statements are left out of what is measured.

/** Task creations and edits: what the log must not read. */
async function taskWorkOfTheCompany() {
  await t.db.execute(sql`
    INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id, payload, occurred_at, dispatched_at)
    SELECT 'W' || lpad(n::text, 25, '0'), ${admin.companyId},
           CASE WHEN n % 2 = 0 THEN 'task.created' ELSE 'task.updated' END, 'task',
           'T' || lpad((n / 2)::text, 25, '0'), 'user', ${admin.id},
           jsonb_build_object('after', jsonb_build_object('title', 'Tarefa ' || n)),
           timestamptz '2026-01-01T12:00:00Z' + n * interval '1 minute', now()
    FROM generate_series(1, ${TASK_EVENTS}) AS n`);
}

/**
 * Stages created over the same months on 30 boards deleted since: what the log lists. The
 * boards' names then come from their events, which is read too.
 */
async function administrativeEvents() {
  await t.db.execute(sql`
    INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id, payload, occurred_at, dispatched_at)
    SELECT 'L' || lpad(n::text, 25, '0'), ${admin.companyId}, 'board.stage_created', 'board',
           'B' || lpad((n % 30)::text, 25, '0'), 'user', ${admin.id},
           jsonb_build_object('stageId', 'S' || lpad(n::text, 25, '0'), 'after', jsonb_build_object(
             'name', 'Etapa ' || n, 'position', 'a' || n, 'timeBehaviour', 'not_counting',
             'isAborted', false, 'isOrganizedAutomatically', false, 'isFixed', false)),
           timestamptz '2026-01-01T12:00:00Z' + n * interval '3 hours', now()
    FROM generate_series(1, ${LOG_EVENTS}) AS n`);
}

async function eventsReadBy(query: string): Promise<number> {
  return tableRowsReadBy(
    t.db,
    'events',
    async () => {
      const reply = await t.app.inject({
        method: 'GET',
        url: `/api/v1/activity-log${query}`,
        headers: { cookie },
      });
      expect(reply.statusCode, reply.body).toBe(200);
    },
    isLiveFeedRead,
  );
}

test('the first page reads the log events, not the task work', async () => {
  // Before the index: all 60,000 events of the company, for the page and again for the total.
  expect(await eventsReadBy('')).toBeLessThanOrEqual(MOST_READ);
});

test('a later page, oldest first, reads no more than that', async () => {
  expect(await eventsReadBy('?page=5&sort=oldest')).toBeLessThanOrEqual(MOST_READ);
});

test('filtered by person, Ação and period, it still reads only log events', async () => {
  const query = `?actor=${admin.id}&action=stageCreated&from=2026-01-05&to=2026-02-10`;
  expect(await eventsReadBy(query)).toBeLessThanOrEqual(MOST_READ);
});
