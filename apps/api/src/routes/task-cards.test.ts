// `GET /tasks/cards`: the board's columns ask for their tasks as cards, the same tasks, order and
// pages as `GET /tasks`, without what is inside a task (its description, its chain). Owner
// request 2026-12-09: big boards opened too slowly (docs/reports/2026-12-09-board-load.md).
import { users } from '@rr/db';
import { taskCardResponse, type TaskCardResponse } from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { addBoardMember } from '../commands/boards.js';
import { createTag, setTaskTags } from '../commands/tags.js';
import { moveTask, updateTask } from '../commands/tasks.js';
import { countQueries } from '../test/count-queries.js';
import { buildTestApp, createTestUser, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

let t: TestApp;
let app: FastifyInstance;
let world: TaskWorld;
let memberCookie: string;
let outsiderCookie: string;

async function get(cookie: string, path: string) {
  const res = await app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
  return { status: res.statusCode, body: res.json() };
}

function columnQuery(stageId: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({ stageId, order: 'position', ...extra }).toString();
}

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  world = await createTaskWorld(t.db);
  memberCookie = await loginAs(app, world.member);
  const outsider = await createTestUser(t.db, world.admin, { name: 'Olga de Fora' });
  outsiderCookie = await loginAs(app, outsider);
});

afterAll(async () => {
  await t.close();
});

test('a column’s cards carry what a card shows and nothing from inside the task', async () => {
  const main = await world.chainedTask('Revisar o contrato');
  const description = '<p>Um texto longo que o card não mostra.</p>';
  await world.run(updateTask, { number: main.number, changes: { description } });
  const tag = await world.run(createTag, { name: 'Financeiro' });
  await world.run(setTaskTags, { number: main.number, tagIds: [tag.id] });
  await world.comment(main.number, 'Primeiro comentário');
  await world.comment(main.number, 'Segundo comentário');

  const { status, body } = await get(memberCookie, `/tasks/cards?${columnQuery(world.backlogId)}`);

  expect(status).toBe(200);
  const card = body.items.find((item: TaskCardResponse) => item.number === main.number);
  expect(taskCardResponse.strict().parse(card)).toEqual(card);
  expect(card).not.toHaveProperty('description');
  expect(card).not.toHaveProperty('chain');
  expect(card.title).toBe('Revisar o contrato');
  expect(card.tags.map((cardTag: { name: string }) => cardTag.name)).toEqual(['Financeiro']);
  expect(card.commentCount).toBe(2);
  expect(card.isLocked).toBe(false);
});

test('the cards are the tasks of GET /tasks, in its order and pages', async () => {
  for (let index = 0; index < 5; index++) await world.newTask({ title: `Página ${index}` });
  const query = columnQuery(world.backlogId, { limit: '2' });

  const full = await get(memberCookie, `/tasks?${query}`);
  const cards = await get(memberCookie, `/tasks/cards?${query}`);
  const numbers = (page: { items: { number: number }[] }) => page.items.map((task) => task.number);
  expect(numbers(cards.body)).toEqual(numbers(full.body));
  expect(cards.body.nextCursor).toBe(full.body.nextCursor);

  const next = `${query}&cursor=${encodeURIComponent(cards.body.nextCursor)}`;
  const fullNext = await get(memberCookie, `/tasks?${next}`);
  const cardsNext = await get(memberCookie, `/tasks/cards?${next}`);
  expect(numbers(cardsNext.body)).toEqual(numbers(fullNext.body));
});

// What each card may offer (canEdit, canDelete) is worked out for the page, also when the reaches
// are narrow and whose each task is has to be read: big boards must open fast (owner, 2026-12-09).
test('a page of cards costs the same queries whatever its size, at a narrow reach too', async () => {
  const person = await createTestUser(t.db, world.admin, { name: 'Nara Própria' });
  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/permission-profiles',
    headers: { cookie: await loginAs(app, world.admin) },
    payload: {
      name: 'Só as próprias',
      grants: ['tasks.edit', 'tasks.delete'],
      reaches: { 'tasks.edit': 'own', 'tasks.delete': 'team' },
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  await t.db.update(users).set({ profileId: created.json().id }).where(eq(users.id, person.id));
  await world.run(addBoardMember, { boardId: world.boardId, userId: person.id });
  for (let index = 0; index < 12; index++) await world.newTask({ title: `Custo ${index}` });
  const cookie = await loginAs(app, person);
  const queriesFor = (limit: string) =>
    countQueries(t.db, async () => {
      const page = await get(cookie, `/tasks/cards?${columnQuery(world.backlogId, { limit })}`);
      expect(page.body.items).toHaveLength(Number(limit));
      expect(page.body.items[0]).toMatchObject({ canEdit: false, canDelete: false });
    });

  expect(await queriesFor('12')).toBe(await queriesFor('2'));
});

test('a delivered task’s card is locked, as the task is', async () => {
  const task = await world.newTask({ title: 'Para entregar' });
  await world.run(moveTask, { number: task.number, stageId: world.doneId });

  const { body } = await get(
    memberCookie,
    `/tasks/cards?${new URLSearchParams({ stageId: world.doneId, order: 'newestInStage' })}`,
  );

  expect(body.items.find((card: TaskCardResponse) => card.number === task.number).isLocked).toBe(
    true,
  );
});

test('a column of a board the person does not see is not found, never forbidden', async () => {
  const { status } = await get(outsiderCookie, `/tasks/cards?${columnQuery(world.backlogId)}`);
  expect(status).toBe(404);
});

test('without a session there are no cards', async () => {
  const res = await app.inject({
    method: 'GET',
    url: `/api/v1/tasks/cards?${columnQuery(world.backlogId)}`,
  });
  expect(res.statusCode).toBe(401);
});
