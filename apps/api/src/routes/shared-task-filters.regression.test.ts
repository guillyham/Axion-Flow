// Every task list applies the sidebar's filters before counting and paging in SQL.
import { clients, projects, taskFollowers } from '@rr/db';
import { newId } from '@rr/shared';
import { beforeAll, afterAll, expect, test } from 'vitest';
import { createTag, setTaskTags } from '../commands/tags.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

let app: TestApp;
let world: TaskWorld;
let cookie: string;
let projectId: string;
let filters: Record<string, string>;

beforeAll(async () => {
  app = await buildTestApp();
  world = await createTaskWorld(app.db);
  cookie = await loginAs(app.app, world.admin);
  const clientId = newId();
  projectId = newId();
  await app.db
    .insert(clients)
    .values({ id: clientId, companyId: world.admin.companyId, name: 'Cliente' });
  await app.db
    .insert(projects)
    .values({ id: projectId, companyId: world.admin.companyId, clientId, name: 'Projeto' });
  const tag = await world.run(createTag, { name: 'Filter regression' });
  for (let index = 0; index < 36; index++) {
    const task = await world.newTask({
      projectId,
      typeId: world.revisaoTypeId,
      isUrgent: true,
      assigneeIds: [world.member.id],
      desiredStartAt: '2026-11-01T12:00:00Z',
      desiredDueAt: '2026-12-01T12:00:00Z',
    });
    await world.run(setTaskTags, { number: task.number, tagIds: [tag.id] });
    if (index < 35)
      await app.db.insert(taskFollowers).values({ taskId: task.id, userId: world.member.id });
  }
  filters = {
    boardIds: world.boardId,
    stageIds: world.backlogId,
    projectIds: projectId,
    typeIds: world.revisaoTypeId,
    tagIds: tag.id,
    assigneeIds: world.member.id,
    followerIds: world.member.id,
    urgent: 'true',
    start: '2026-11-01T00:00:00Z..2026-11-02T00:00:00Z',
    due: '2026-12-01T00:00:00Z..2026-12-02T00:00:00Z',
  };
});
afterAll(async () => {
  await app.close();
});

const get = async (path: string) => {
  const response = await app.app.inject({
    method: 'GET',
    url: `/api/v1${path}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json();
};

test('company and project tables count only matches and return the requested page', async () => {
  const query = new URLSearchParams({
    taskFilters: JSON.stringify(filters),
    page: '2',
    pageSize: '10',
    sort: 'number',
  });
  for (const path of ['/tasks/table', `/projects/${projectId}/tasks`]) {
    const page = await get(`${path}?${query}`);
    expect(page.total).toBe(35);
    expect(page.items).toHaveLength(10);
  }
});

test('Eu task pages apply board, stage and follower filters before selecting a page', async () => {
  const page = await get(`/tasks?${new URLSearchParams({ ...filters, limit: '100' })}`);
  expect(page.items).toHaveLength(35);
});

test('Eu counts matching tasks without downloading all their rows', async () => {
  const response = await get(`/tasks/count?${new URLSearchParams(filters)}`);
  expect(response.count).toBe(35);
});

test('filter choices come from the full visible scope, not company catalogues or the first page', async () => {
  const query = new URLSearchParams({
    scope: JSON.stringify({ assignedTo: world.member.id, stageKind: 'open' }),
  });
  const response = await get(`/tasks/filter-options?${query}`);
  expect(response.boardIds.map((choice: { id: string }) => choice.id)).toEqual([world.boardId]);
  expect(response.projectIds.map((choice: { id: string }) => choice.id)).toContain(projectId);
  expect(response.assigneeIds.map((choice: { id: string }) => choice.id)).toEqual([
    world.member.id,
  ]);
  expect(response.creatorIds.map((choice: { id: string }) => choice.id)).toEqual([world.admin.id]);
  expect(response.typeIds.map((choice: { id: string }) => choice.id)).toEqual([
    world.revisaoTypeId,
  ]);
  const empty = await get(
    `/tasks/filter-options?${new URLSearchParams({ scope: JSON.stringify({ assignedTo: world.member.id, stageKind: 'done' }) })}`,
  );
  expect(empty.boardIds).toEqual([]);
});

test('due paging puts undated tasks last without skipping them', async () => {
  const early = await world.newTask({ desiredDueAt: '2026-10-01T00:00:00Z' });
  for (let index = 0; index < 8; index++) await world.newTask();
  const items: { id: string; number: number; desiredDueAt: string | null }[] = [];
  let cursor: string | null = null;
  do {
    const query: Record<string, string> = { boardId: world.boardId, order: 'due', limit: '10' };
    if (cursor) query.cursor = cursor;
    const page = await get(`/tasks?${new URLSearchParams(query)}`);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  expect(items[0]!.number).toBe(early.number);
  expect(items).toHaveLength(45);
  expect(new Set(items.map((task) => task.id)).size).toBe(45);
  expect(items.slice(-8).every((task) => task.desiredDueAt === null)).toBe(true);
});

test.each(['due', 'newestCreated', 'newestUpdated'])(
  'Eu pages ordered by %s do not repeat tasks on the next page',
  async (order) => {
    const query = { ...filters, order, limit: '10' };
    const first = await get(`/tasks?${new URLSearchParams(query)}`);
    const second = await get(
      `/tasks?${new URLSearchParams({ ...query, cursor: first.nextCursor })}`,
    );
    expect(first.items).toHaveLength(10);
    expect(second.items).toHaveLength(10);
    expect(
      new Set([...first.items, ...second.items].map((task: { id: string }) => task.id)).size,
    ).toBe(20);
  },
);
