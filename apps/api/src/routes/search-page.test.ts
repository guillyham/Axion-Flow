// Paginated full-text search shares the global search visibility and ranking, beyond its top eight.
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';
import { afterEach, beforeEach, expect, test } from 'vitest';
let t: TestApp;
let cookie: string;
let projectId: string;
beforeEach(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
  projectId = await createTestProject(t.db, admin);
});
afterEach(async () => t.close());
async function post(path: string, body: object) {
  const response = await t.app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie },
    payload: body,
  });
  expect(response.statusCode).toBe(201);
  return response.json();
}
test('all matching visible tasks can be paged without duplicates; cursors bind to the query', async () => {
  const bot = await post('/integrations/bots', { name: 'Search reader' });
  const board = await post('/boards', { name: 'Visible', memberIds: [bot.id] });
  const hidden = await post('/boards', { name: 'Hidden' });
  const visible: number[] = [];
  for (let index = 0; index < 11; index += 1) {
    const task = await post('/tasks', {
      boardId: board.id,
      projectId,
      title: `Paginação especial ${index}`,
      description: '<p>Autenticação federada</p>',
    });
    visible.push(task.number);
  }
  await post('/tasks', { boardId: hidden.id, projectId, title: 'Paginação especial oculta' });
  const headers = { 'app-key': bot.credentials.appKey, 'user-token': bot.credentials.userToken };
  const get = (q: string, cursor?: string) =>
    t.app.inject({
      method: 'GET',
      url: `/api/v1/search/tasks?q=${encodeURIComponent(q)}&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      headers,
    });
  let cursor: string | undefined;
  const found: number[] = [];
  let firstCursor: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const response = await get('paginacao', cursor);
    expect(response.statusCode).toBe(200);
    const result = response.json();
    expect(result.items.length).toBeLessThanOrEqual(3);
    found.push(...result.items.map((row: { number: number }) => row.number));
    firstCursor ??= result.nextCursor;
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  expect(found).toHaveLength(11);
  expect(new Set(found).size).toBe(11);
  expect([...found].sort((a, b) => a - b)).toEqual(visible.sort((a, b) => a - b));
  expect((await get('outro termo', firstCursor)).statusCode).toBe(400);
  const descriptions = await get('autenticacao');
  expect(descriptions.json().items).toHaveLength(3);
  expect(
    descriptions
      .json()
      .items.every((row: { matchedIn: string }) => row.matchedIn === 'description'),
  ).toBe(true);
  const exact = await get(`#${visible[0]}`);
  expect(exact.json().items.map((row: { number: number }) => row.number)).toEqual([visible[0]]);
});
