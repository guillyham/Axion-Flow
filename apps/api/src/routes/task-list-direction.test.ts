// `GET /tasks?direction=`: Eu's Crescente / Decrescente button (owner request 2026-12-09). Each
// order keeps its usual direction when none is asked for; the other direction is the same list
// reversed, a page at a time, with undated tasks still last when ordering by due date.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

type Item = { id: string; number: number; desiredDueAt: string | null };

let app: TestApp;
let world: TaskWorld;
let cookie: string;

beforeAll(async () => {
  app = await buildTestApp();
  world = await createTaskWorld(app.db);
  cookie = await loginAs(app.app, world.admin);
  const dueDays = [
    '2026-12-03',
    '2026-12-01',
    null,
    '2026-12-05',
    '2026-12-01',
    null,
    '2026-12-02',
  ];
  for (const day of dueDays) {
    await world.newTask({ desiredDueAt: day === null ? null : `${day}T12:00:00.000Z` });
  }
});

afterAll(async () => {
  await app.close();
});

/** Every task of the board in that order, read three at a time. */
async function allPages(order: string, direction?: string): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: string | null = null;
  do {
    const query: Record<string, string> = { boardId: world.boardId, order, limit: '3' };
    if (direction) query.direction = direction;
    if (cursor) query.cursor = cursor;
    const response = await app.app.inject({
      method: 'GET',
      url: `/api/v1/tasks?${new URLSearchParams(query)}`,
      headers: { cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    const page = response.json<{ items: Item[]; nextCursor: string | null }>();
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

const numbers = (items: Item[]) => items.map((item) => item.number);

test.each(['newestCreated', 'newestUpdated', 'number'])(
  'ordered by %s, the other direction is the same tasks reversed',
  async (order) => {
    const usual = await allPages(order);
    const ascending = await allPages(order, 'asc');
    const descending = await allPages(order, 'desc');

    expect(usual).toHaveLength(7);
    expect(numbers(descending)).toEqual(numbers(ascending).reverse());
  },
);

test('without a direction each order keeps its usual one: newest first, numbers up', async () => {
  expect(numbers(await allPages('newestCreated'))).toEqual(
    numbers(await allPages('newestCreated', 'desc')),
  );
  expect(numbers(await allPages('number'))).toEqual(numbers(await allPages('number', 'asc')));
});

test('by due date, descending puts the latest day first and the undated tasks still last', async () => {
  const ascending = await allPages('due');
  const descending = await allPages('due', 'desc');

  const days = (items: Item[]) => items.map((item) => item.desiredDueAt?.slice(0, 10) ?? null);
  expect(days(ascending)).toEqual([
    '2026-12-01',
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
    '2026-12-05',
    null,
    null,
  ]);
  expect(days(descending)).toEqual([
    '2026-12-05',
    '2026-12-03',
    '2026-12-02',
    '2026-12-01',
    '2026-12-01',
    null,
    null,
  ]);
  expect(new Set(numbers(descending)).size).toBe(7);
});

test('a direction that is not asc or desc is refused', async () => {
  const response = await app.app.inject({
    method: 'GET',
    url: `/api/v1/tasks?boardId=${world.boardId}&order=due&direction=sideways`,
    headers: { cookie },
  });
  expect(response.statusCode).toBe(400);
});
