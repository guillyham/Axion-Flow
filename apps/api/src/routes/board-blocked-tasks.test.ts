// `GET /boards/:id/blocked-tasks`: which of a board's open tasks are blocked and by which column
// rules, so each card can show the ⚠ the board's "Bloqueadas" counts. It must list exactly the
// tasks `blocked-task-count` counts.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { moveTask } from '../commands/tasks.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

let app: TestApp;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(async () => app.close());

async function fixture() {
  const world = await createTaskWorld(app.db);
  const cookie = await loginAs(app.app, world.admin);
  return { world, cookie };
}

async function get(cookie: string, path: string) {
  return app.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
}

async function addDoneRule(cookie: string, world: TaskWorld, text: string) {
  const result = await app.app.inject({
    method: 'POST',
    url: `/api/v1/boards/${world.boardId}/column-rules`,
    headers: { cookie },
    payload: {
      stageId: world.doneId,
      requirement: { kind: 'description_text', text },
      taskTypeIds: null,
    },
  });
  expect(result.statusCode, result.body).toBe(201);
  return result.json().items.at(-1) as { id: string };
}

test('lists each blocked open task once, with the rules it misses, as the count counts them', async () => {
  const { world, cookie } = await fixture();
  const finished = await world.newTask();
  await world.run(moveTask, { number: finished.number, stageId: world.doneId });
  const changelog = await addDoneRule(cookie, world, 'Changelog');
  const releaseNotes = await addDoneRule(cookie, world, 'Release notes');
  const missingBoth = await world.newTask({ description: '<p>Nada</p>' });
  const missingOne = await world.newTask({ description: '<p>Changelog</p>' });
  await world.newTask({ description: '<p>Changelog e Release notes</p>' });

  const result = await get(cookie, `/boards/${world.boardId}/blocked-tasks`);

  expect(result.statusCode, result.body).toBe(200);
  const body = result.json();
  expect(body.tasks).toHaveLength(2);
  const byTask = new Map(
    body.tasks.map((task: { taskId: string; ruleIds: string[] }) => [task.taskId, task.ruleIds]),
  );
  expect(new Set(byTask.get(missingBoth.id) as string[])).toEqual(
    new Set([changelog.id, releaseNotes.id]),
  );
  expect(byTask.get(missingOne.id)).toEqual([releaseNotes.id]);
  expect(body.rules.map((rule: { id: string }) => rule.id).sort()).toEqual(
    [changelog.id, releaseNotes.id].sort(),
  );
  expect(body.rules[0]).toMatchObject({ stageName: expect.any(String) });
  const count = await get(cookie, `/boards/${world.boardId}/blocked-task-count`);
  expect(count.json().count).toBe(body.tasks.length);
});

test('a board without column rules has no blocked tasks', async () => {
  const { world, cookie } = await fixture();
  await world.newTask();

  const result = await get(cookie, `/boards/${world.boardId}/blocked-tasks`);

  expect(result.statusCode, result.body).toBe(200);
  expect(result.json()).toEqual({ tasks: [], rules: [] });
});

test('another company cannot read the list', async () => {
  const { world } = await fixture();
  const other = await fixture();

  const result = await get(other.cookie, `/boards/${world.boardId}/blocked-tasks`);

  expect(result.statusCode).toBe(404);
});
