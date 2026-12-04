// The scale generator at its tiny size: the rows it writes are the rows the app would write, so
// the simulation measures the app reading data it recognises.
import { eventPayloads, isEventType } from '@rr/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../helpers.js';
import { generateScaleData, type ScaleWorld } from './scale-data.js';
import { TINY_SCALE } from './scale-sizes.js';

let t: TestApp;
let world: ScaleWorld;

beforeAll(async () => {
  t = await buildTestApp();
  world = await generateScaleData(t.db, TINY_SCALE);
}, 120_000);
afterAll(async () => t?.close());

test('fills every table to the sizes asked for', () => {
  expect(world.counts.tasks).toBe(TINY_SCALE.tasks);
  expect(world.counts.boards).toBe(TINY_SCALE.boards);
  expect(world.counts.teams).toBe(TINY_SCALE.teams);
  expect(world.boards[0]!.kind).toBe('large');
  expect(world.boards[0]!.taskCount).toBe(TINY_SCALE.largeBoardTasks[0]);
  for (const table of ['task_assignees', 'task_comments', 'time_entries', 'notifications'])
    expect(world.counts[table], table).toBeGreaterThan(0);
  // Every task has its created event at least, and comments and time add more.
  expect(world.counts.events).toBeGreaterThan(TINY_SCALE.tasks * 3);
});

test('every generated event payload passes the app own event schema', async () => {
  const { rows } = await t.db.$client.query<{ type: string; payload: unknown }>(
    `SELECT DISTINCT ON (type) type, payload FROM events
     WHERE company_id = $1 AND type NOT IN ('company.created', 'user.created')
     ORDER BY type, seq`,
    [world.companyId],
  );
  expect(rows.length).toBeGreaterThanOrEqual(9);
  for (const { type, payload } of rows) {
    expect(isEventType(type), type).toBe(true);
    if (!isEventType(type)) continue;
    const parsed = eventPayloads[type].safeParse(payload);
    expect(parsed.success, `${type}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
  }
});

test('each persona logs in and reads what its access allows', async () => {
  const largest = world.boards[0]!;
  const read = async (cookie: string, url: string) =>
    t.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { cookie } });
  for (const persona of ['admin', 'manager', 'member', 'guest'] as const) {
    const cookie = await loginAs(t.app, world.personas[persona]);
    const board = await read(cookie, `/boards/${largest.id}`);
    expect(board.statusCode, persona).toBe(200);
  }
  const follower = await loginAs(t.app, world.personas.follower);
  expect((await read(follower, `/boards/${largest.id}`)).statusCode).toBe(404);
  const followed = await read(follower, `/tasks?followedBy=${world.personas.follower.id}&limit=50`);
  expect(followed.statusCode).toBe(200);
  expect(followed.json().items.length).toBeGreaterThan(0);
});

test('a column page lists the generated tasks in position order', async () => {
  const largest = world.boards[0]!;
  const cookie = await loginAs(t.app, world.personas.admin);
  const page = await t.app.inject({
    method: 'GET',
    url: `/api/v1/tasks?boardId=${largest.id}&stageId=${largest.stageIds.backlog}&limit=30`,
    headers: { cookie },
  });
  expect(page.statusCode).toBe(200);
  const positions = page.json().items.map((task: { position: string }) => task.position);
  expect(positions.length).toBeGreaterThan(0);
  expect([...positions].sort()).toEqual(positions);
});
