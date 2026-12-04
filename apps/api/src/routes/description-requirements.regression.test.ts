// Live blocked totals and move validation must agree, without counting finished tasks.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { moveTask } from '../commands/tasks.js';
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
async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  return app.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
}
async function count(cookie: string, world: TaskWorld) {
  const result = await call(cookie, 'GET', `/boards/${world.boardId}/blocked-task-count`);
  expect(result.statusCode, result.body).toBe(200);
  return result.json().count;
}
async function rule(
  cookie: string,
  world: TaskWorld,
  requirement: object,
  taskTypeIds: string[] | null = null,
) {
  const result = await call(cookie, 'POST', `/boards/${world.boardId}/column-rules`, {
    stageId: world.doneId,
    requirement,
    taskTypeIds,
  });
  expect(result.statusCode, result.body).toBe(201);
  return result.json().items.at(-1);
}

test('attachment requirements count each open task once and exclude finished tasks', async () => {
  const { world, cookie } = await fixture();
  const finished = await world.newTask();
  await world.run(moveTask, { number: finished.number, stageId: world.doneId });
  await world.newTask();
  await world.newTask();
  await rule(cookie, world, { kind: 'attachment_extension', extensions: ['sql'] });
  await rule(cookie, world, { kind: 'attachment_extension', extensions: ['zip'] });
  expect(await count(cookie, world)).toBe(2);
});
test('description text is a case-insensitive literal substring of visible description text', async () => {
  const { world, cookie } = await fixture();
  await rule(cookie, world, { kind: 'description_text', text: 'Changelog' });
  for (const description of [
    '== changelog',
    '== changelog ==',
    'CHANGELOG...',
    '<h2>Change<strong>log</strong></h2>',
    '<p>&#67;hangelog</p>',
  ]) {
    const task = await world.newTask({ description });
    const result = await call(cookie, 'POST', `/tasks/${task.number}/move`, {
      stageId: world.doneId,
    });
    expect(result.statusCode, result.body).toBe(200);
  }
  for (const description of [
    null,
    '<p>Missing required section</p>',
    '<a href="https://example.com/Changelog">link</a>',
  ]) {
    const task = await world.newTask({ description });
    const result = await call(cookie, 'POST', `/tasks/${task.number}/move`, {
      stageId: world.doneId,
    });
    expect(result.statusCode, result.body).toBe(422);
    expect(result.json().error.details.unmet[0].requirement).toEqual({
      kind: 'description_text',
      text: 'Changelog',
    });
  }
  expect(await count(cookie, world)).toBe(3);
});
test('type scope, description edits and rule changes immediately change the blocked count', async () => {
  const { world, cookie } = await fixture();
  const task = await world.newTask({ typeId: world.revisaoTypeId });
  await world.newTask({ typeId: world.testeTypeId });
  const saved = await rule(cookie, world, { kind: 'description_text', text: 'Changelog' }, [
    world.revisaoTypeId,
  ]);
  expect(await count(cookie, world)).toBe(1);
  expect(
    (await call(cookie, 'PATCH', `/tasks/${task.number}`, { description: '<p>Changelog</p>' }))
      .statusCode,
  ).toBe(200);
  expect(await count(cookie, world)).toBe(0);
  expect(
    (
      await call(cookie, 'PUT', `/column-rules/${saved.id}`, {
        stageId: world.doneId,
        requirement: { kind: 'description_text', text: 'Release notes' },
        taskTypeIds: null,
      })
    ).statusCode,
  ).toBe(200);
  expect(await count(cookie, world)).toBe(2);
  expect((await call(cookie, 'DELETE', `/column-rules/${saved.id}`)).statusCode).toBe(200);
  expect(await count(cookie, world)).toBe(0);
});
test('required punctuation stays literal and HTML entities/formatting do not break a phrase', async () => {
  const { world, cookie } = await fixture();
  await rule(cookie, world, { kind: 'description_text', text: 'R&D 100%_done' });
  const valid = await world.newTask({ description: '<p>R&amp;D <strong>100%_done</strong></p>' });
  const invalid = await world.newTask({ description: 'R&D 100xxdone' });
  expect(
    (await call(cookie, 'POST', `/tasks/${valid.number}/move`, { stageId: world.doneId }))
      .statusCode,
  ).toBe(200);
  expect(
    (await call(cookie, 'POST', `/tasks/${invalid.number}/move`, { stageId: world.doneId }))
      .statusCode,
  ).toBe(422);
  expect(await count(cookie, world)).toBe(1);
});

test('text requirements copy to a new board and explicit overrides remain readable in reports', async () => {
  const { world, cookie } = await fixture();
  await rule(cookie, world, { kind: 'description_text', text: 'Changelog' });
  const copied = await call(cookie, 'POST', '/boards', {
    name: 'Copied text requirements',
    copyAutomationsFromBoardId: world.boardId,
  });
  expect(copied.statusCode, copied.body).toBe(201);
  const rules = await call(cookie, 'GET', `/boards/${copied.json().id}/column-rules`);
  expect(rules.json().items[0].requirement).toEqual({
    kind: 'description_text',
    text: 'Changelog',
  });
  const task = await world.newTask();
  const moved = await call(cookie, 'POST', `/tasks/${task.number}/move`, {
    stageId: world.doneId,
    overrideColumnRules: true,
  });
  expect(moved.statusCode, moved.body).toBe(200);
  const { rows: rows } = await app.db.$client.query(
    'SELECT missing FROM report_column_rule_bypasses WHERE task_id=$1',
    [task.id],
  );
  expect((rows as { missing: string }[])[0]!.missing).toBe('Texto na descrição: Changelog');
  expect(await count(cookie, world)).toBe(0);
});

test('empty text is refused and another company cannot read the counter', async () => {
  const { world, cookie } = await fixture();
  const bad = await call(cookie, 'POST', `/boards/${world.boardId}/column-rules`, {
    stageId: world.doneId,
    requirement: { kind: 'description_text', text: '   ' },
    taskTypeIds: null,
  });
  expect(bad.statusCode).toBe(400);
  const other = await fixture();
  expect(
    (await call(other.cookie, 'GET', `/boards/${world.boardId}/blocked-task-count`)).statusCode,
  ).toBe(404);
});
