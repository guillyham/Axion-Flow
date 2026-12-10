// `GET /tasks/rows`: Eu's lists (Tarefas para mim, Que criei, Que sigo, Ajustar horas) ask for
// their tasks as rows, the same tasks, order and pages as `GET /tasks/cards`, with only what a row
// shows. Owner, 2026-12-09: a list selects only what the list needs; never a task's description
// or its comments (a row shows how many comments there are, counted in their index).
import { taskListRowResponse, type TaskListRowResponse } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { createTag, setTaskTags } from '../commands/tags.js';
import { moveTask, updateTask } from '../commands/tasks.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { statementsOf } from '../test/plan-reads.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

let t: TestApp;
let app: FastifyInstance;
let world: TaskWorld;
let adminCookie: string;

async function get(path: string) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/v1${path}`,
    headers: { cookie: adminCookie },
  });
  return { status: res.statusCode, body: res.json() };
}

/** Eu's "Que criei" list of the admin, open tasks, in `order`. */
function listQuery(order: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    createdBy: world.admin.id,
    stageKind: 'open',
    order,
    ...extra,
  }).toString();
}

const ROW_FIELDS = [
  'boardId',
  'commentCount',
  'desiredDueAt',
  'enteredStageAt',
  'estimateMinutes',
  'id',
  'isClosed',
  'isLocked',
  'isOngoing',
  'isUrgent',
  'number',
  'projectId',
  'stageId',
  'title',
  'typeId',
];

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  world = await createTaskWorld(t.db);
  adminCookie = await loginAs(app, world.admin);
});

afterAll(async () => {
  await t.close();
});

test('a row carries what Eu’s row shows and nothing else', async () => {
  const task = await world.newTask({ title: 'Revisar o contrato' });
  await world.run(updateTask, {
    number: task.number,
    changes: { description: '<p>Um texto longo que a lista não mostra.</p>' },
  });
  const tag = await world.run(createTag, { name: 'Financeiro' });
  await world.run(setTaskTags, { number: task.number, tagIds: [tag.id] });
  await world.comment(task.number, 'Primeiro comentário');
  await world.comment(task.number, 'Segundo comentário');

  const { status, body } = await get(`/tasks/rows?${listQuery('due')}`);

  expect(status).toBe(200);
  const row = body.items.find((item: TaskListRowResponse) => item.number === task.number);
  expect(taskListRowResponse.strict().parse(row)).toEqual(row);
  expect(Object.keys(row).sort()).toEqual(ROW_FIELDS);
  expect(row.title).toBe('Revisar o contrato');
  expect(row.commentCount).toBe(2);
  expect(row.isLocked).toBe(false);
});

test('the list selects only the columns a row needs, and never reads a comment', async () => {
  const task = await world.newTask({ title: 'Com comentário' });
  await world.comment(task.number, 'Um comentário que a lista não lê');

  const statements = await statementsOf(t.db, () => get(`/tasks/rows?${listQuery('due')}`));
  const sql = statements.map((statement) => statement.text);

  const page = sql.find((text) => /^select .* from "tasks"/is.test(text));
  expect(page).toBeDefined();
  const selected = page!.slice(0, page!.toLowerCase().indexOf(' from "tasks"'));
  for (const column of [
    'description',
    'created_by',
    'created_at',
    'updated_at',
    'desired_start_at',
    'runrunit_started_at',
    'runrunit_closed_at',
    'created_from_task_id',
    'created_from_task_number',
    'main_task_id',
    'position',
  ]) {
    expect(selected).not.toContain(`"${column}"`);
  }
  // Comments are counted, never read; no tags, names or board rights are looked up.
  for (const text of sql) {
    expect(text).not.toContain('"body"');
    expect(text).not.toContain('"task_tags"');
    expect(text).not.toContain('"users"."name"');
    expect(text).not.toContain('from "boards"');
  }
});

test.each(['due', 'number', 'newestCreated', 'newestUpdated', 'newestInStage'])(
  'the rows are the tasks of GET /tasks/cards, in its order and pages (%s)',
  async (order) => {
    for (let index = 0; index < 4; index++) await world.newTask({ title: `Página ${index}` });
    const query = listQuery(order, { limit: '2' });
    const numbers = (page: { items: { number: number }[] }) =>
      page.items.map((task) => task.number);

    const cards = await get(`/tasks/cards?${query}`);
    const rows = await get(`/tasks/rows?${query}`);
    expect(rows.status).toBe(200);
    expect(numbers(rows.body)).toEqual(numbers(cards.body));
    expect(rows.body.nextCursor).toBe(cards.body.nextCursor);

    const next = `${query}&cursor=${encodeURIComponent(rows.body.nextCursor)}`;
    const cardsNext = await get(`/tasks/cards?${next}`);
    const rowsNext = await get(`/tasks/rows?${next}`);
    expect(numbers(rowsNext.body)).toEqual(numbers(cardsNext.body));
    expect(rowsNext.body.nextCursor).toBe(cardsNext.body.nextCursor);
  },
);

test('a delivered task’s row is locked, as its card is', async () => {
  const task = await world.newTask({ title: 'Para entregar' });
  await world.run(moveTask, { number: task.number, stageId: world.doneId });

  const { body } = await get(`/tasks/rows?${listQuery('newestInStage', { stageKind: 'done' })}`);

  const row = body.items.find((item: TaskListRowResponse) => item.number === task.number);
  expect(row.isLocked).toBe(true);
});

test('the rows answer 401 without a login and 400 for an unknown order', async () => {
  const anonymous = await app.inject({ method: 'GET', url: '/api/v1/tasks/rows' });
  expect(anonymous.statusCode).toBe(401);
  const { status } = await get('/tasks/rows?order=sideways');
  expect(status).toBe(400);
});
