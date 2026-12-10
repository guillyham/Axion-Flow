// `GET /tasks?order=stage`: Eu's "Por etapa" (owner request 2026-12-10, "each task goes into their
// group"). The tasks come grouped by their stage, the groups in the boards' own order: every open
// stage before every done one; boards as the app lists them (names A→Z, the highest sprint number
// first); each board's stages in its column order. Inside a stage, the soonest due date first and
// the undated tasks last. Pages never split a group out of order, so "Carregar mais" only
// continues the last group or starts the next one.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createBoard, createStage } from '../commands/boards.js';
import { createTask, moveTask } from '../commands/tasks.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

type Item = { id: string; number: number; title: string };

let app: TestApp;
let world: TaskWorld;
let cookie: string;

/** The titles in the order the tasks are expected, each named after its stage. */
const expected: string[] = [];

beforeAll(async () => {
  app = await buildTestApp();
  world = await createTaskWorld(app.db);
  cookie = await loginAs(app.app, world.admin);
  const { run, projectId } = world;

  /** A board like a team's sprint: Backlog, Fazendo, and a done Feito. */
  async function sprintBoard(name: string) {
    const { board, stages } = await run(createBoard, { name });
    const doing = await run(createStage, { boardId: board.id, name: 'Fazendo' });
    const done = await run(createStage, {
      boardId: board.id,
      name: 'Feito',
      timeBehaviour: 'done',
    });
    return { boardId: board.id, backlogId: stages[0]!.id, doingId: doing.id, doneId: done.id };
  }
  const task = async (boardId: string, stageId: string, title: string, due: string | null) => {
    const created = await run(createTask, {
      boardId,
      projectId,
      title,
      desiredDueAt: due === null ? null : `${due}T12:00:00.000Z`,
    });
    await run(moveTask, { number: created.number, stageId });
  };

  // Created in a muddled order, so neither the number nor the creation date gives the groups.
  const sprint2 = await sprintBoard('Sprint 2');
  const sprint10 = await sprintBoard('Sprint 10');
  const produto = { boardId: world.boardId, backlogId: world.backlogId, doneId: world.doneId };
  await task(sprint2.boardId, sprint2.doneId, 'Sprint 2 · Feito', '2026-12-01');
  await task(sprint10.boardId, sprint10.doingId, 'Sprint 10 · Fazendo · sem prazo', null);
  await task(produto.boardId, produto.doneId, 'Produto · Entregue', null);
  await task(sprint2.boardId, sprint2.backlogId, 'Sprint 2 · Backlog', '2026-12-09');
  await task(sprint10.boardId, sprint10.doingId, 'Sprint 10 · Fazendo · dia 5', '2026-12-05');
  await task(produto.boardId, produto.backlogId, 'Produto · Backlog · dia 20', '2026-12-20');
  await task(sprint10.boardId, sprint10.backlogId, 'Sprint 10 · Backlog', '2026-12-30');
  await task(produto.boardId, produto.backlogId, 'Produto · Backlog · dia 3', '2026-12-03');
  await task(sprint10.boardId, sprint10.doneId, 'Sprint 10 · Feito', null);
  await task(sprint10.boardId, sprint10.doingId, 'Sprint 10 · Fazendo · dia 2', '2026-12-02');

  expected.push(
    // Open stages: Produto, then the Sprint boards newest first, each in its column order.
    'Produto · Backlog · dia 3',
    'Produto · Backlog · dia 20',
    'Sprint 10 · Backlog',
    'Sprint 10 · Fazendo · dia 2',
    'Sprint 10 · Fazendo · dia 5',
    'Sprint 10 · Fazendo · sem prazo',
    'Sprint 2 · Backlog',
    // Then the done stages, in the same board order.
    'Produto · Entregue',
    'Sprint 10 · Feito',
    'Sprint 2 · Feito',
  );
});

afterAll(async () => {
  await app.close();
});

/** Every task the admin created, in `order`, read `limit` at a time from `path`. */
async function allPages(path: string, extra: Record<string, string> = {}): Promise<Item[]> {
  const items: Item[] = [];
  let cursor: string | null = null;
  do {
    const query: Record<string, string> = {
      createdBy: world.admin.id,
      order: 'stage',
      limit: '3',
      ...extra,
    };
    if (cursor) query.cursor = cursor;
    const response = await app.app.inject({
      method: 'GET',
      url: `/api/v1${path}?${new URLSearchParams(query)}`,
      headers: { cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    const page = response.json<{ items: Item[]; nextCursor: string | null }>();
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

const titles = (items: Item[]) => items.map((item) => item.title);

test.each(['/tasks', '/tasks/cards', '/tasks/rows'])(
  '%s groups the tasks by stage, open stages first, in the boards’ order, across pages',
  async (path) => {
    expect(titles(await allPages(path))).toEqual(expected);
  },
);

test('a page of one task at a time still never repeats or skips one', async () => {
  expect(titles(await allPages('/tasks/rows', { limit: '1' }))).toEqual(expected);
});

test('the stage order runs one way only: a direction asked for changes nothing', async () => {
  expect(titles(await allPages('/tasks/rows', { direction: 'desc' }))).toEqual(expected);
});

test('only the open ones, as Eu’s Abertas asks, keep the same groups', async () => {
  const open = expected.filter((title) => !/Entregue|Feito/.test(title));
  expect(titles(await allPages('/tasks/rows', { stageKind: 'open' }))).toEqual(open);
});

test('a cursor from another order is refused', async () => {
  const due = await app.app.inject({
    method: 'GET',
    url: `/api/v1/tasks/rows?${new URLSearchParams({ createdBy: world.admin.id, order: 'due', limit: '1' })}`,
    headers: { cookie },
  });
  const { nextCursor } = due.json<{ nextCursor: string }>();
  const response = await app.app.inject({
    method: 'GET',
    url: `/api/v1/tasks/rows?${new URLSearchParams({ order: 'stage', cursor: nextCursor })}`,
    headers: { cookie },
  });
  expect(response.statusCode).toBe(400);
});
