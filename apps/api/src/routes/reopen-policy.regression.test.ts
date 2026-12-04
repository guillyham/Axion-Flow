// Reopening belongs to assignees/admins and must bring locked-board work onto an open board.
import { boards, tasks } from '@rr/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { createBoard } from '../commands/boards.js';
import { createTask, moveTask } from '../commands/tasks.js';

let app: TestApp;
let world: TaskWorld;
let admin: string;
let member: string;
beforeAll(async () => {
  app = await buildTestApp();
  world = await createTaskWorld(app.db);
  admin = await loginAs(app.app, world.admin);
  member = await loginAs(app.app, world.member);
});
afterAll(async () => app.close());
const call = (
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) =>
  app.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
async function finished(assigneeIds: string[] = []) {
  const task = await world.newTask({ assigneeIds });
  await world.run(moveTask, { number: task.number, stageId: world.doneId });
  return task;
}
test('an assigned person can reopen, another board member and a creator who is not assigned cannot', async () => {
  const own = await finished([world.member.id]);
  expect(
    (await call(member, 'POST', `/tasks/${own.number}/move`, { stageId: world.backlogId }))
      .statusCode,
  ).toBe(200);
  const other = await finished([world.admin.id]);
  expect(
    (await call(member, 'POST', `/tasks/${other.number}/move`, { stageId: world.backlogId }))
      .statusCode,
  ).toBe(403);
  const created = await world.run(
    createTask,
    {
      boardId: world.boardId,
      projectId: world.projectId,
      title: 'Created, assigned elsewhere',
      assigneeIds: [world.admin.id],
    },
    world.member,
  );
  await world.run(moveTask, { number: created.number, stageId: world.doneId });
  expect(
    (await call(member, 'POST', `/tasks/${created.number}/move`, { stageId: world.backlogId }))
      .statusCode,
  ).toBe(403);
  const nobody = await finished();
  expect(
    (await call(member, 'POST', `/tasks/${nobody.number}/move`, { stageId: world.backlogId }))
      .statusCode,
  ).toBe(403);
  expect(
    (await call(admin, 'POST', `/tasks/${nobody.number}/move`, { stageId: world.backlogId }))
      .statusCode,
  ).toBe(200);
});
test('reopening a locked board requires another open board, atomically preserving the reopening history', async () => {
  const task = await finished([world.member.id]);
  const target = await world.run(createBoard, {
    name: 'Available destination',
    memberIds: [world.member.id],
  });
  await app.db.update(boards).set({ isLocked: true }).where(eq(boards.id, world.boardId));
  try {
    const denied = await call(member, 'POST', `/tasks/${task.number}/move`, {
      stageId: world.backlogId,
    });
    expect(denied.statusCode, denied.body).toBe(422);
    expect(denied.json().error.details).toMatchObject({ reason: 'reopen_requires_open_board' });
    expect(
      (await call(admin, 'POST', `/tasks/${task.number}/move`, { stageId: world.backlogId }))
        .statusCode,
    ).toBe(422);
    expect(
      (await call(member, 'GET', `/tasks/${task.number}/reopen-options`)).json()
        .requiresBoardChange,
    ).toBe(true);
    const moved = await call(member, 'POST', `/tasks/${task.number}/move`, {
      boardId: target.board.id,
      stageId: target.stages[0]!.id,
      reopenReason: { note: 'Retomar em outro sprint' },
    });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json()).toMatchObject({ boardId: target.board.id, isLocked: false });
    const history = await call(member, 'GET', `/tasks/${task.number}/log`);
    expect(history.body).toContain('task.reopened');
  } finally {
    await app.db.update(boards).set({ isLocked: false }).where(eq(boards.id, world.boardId));
  }
});
test('reopening options exclude hidden and locked boards and their finished stages', async () => {
  const task = await finished([world.member.id]);
  const hidden = await world.run(createBoard, { name: 'Not visible destination' });
  const locked = await world.run(createBoard, {
    name: 'Locked destination',
    memberIds: [world.member.id],
  });
  await app.db.update(boards).set({ isLocked: true }).where(eq(boards.id, locked.board.id));
  const result = await call(member, 'GET', `/tasks/${task.number}/reopen-options`);
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json().boards.map((board: { id: string }) => board.id)).not.toContain(
    hidden.board.id,
  );
  expect(result.json().boards.map((board: { id: string }) => board.id)).not.toContain(
    locked.board.id,
  );
  expect(
    result
      .json()
      .boards.find((board: { id: string }) => board.id === world.boardId)
      .stages.map((stage: { id: string }) => stage.id),
  ).not.toContain(world.doneId);
  const denied = await call(member, 'POST', `/tasks/${task.number}/move`, {
    boardId: locked.board.id,
    stageId: locked.stages[0]!.id,
  });
  expect(denied.statusCode).toBe(422);
  const [saved] = await app.db.select().from(tasks).where(eq(tasks.id, task.id));
  expect(saved!.stageId).toBe(world.doneId);
});
test('bulk moves enforce the same ownership rule and play never reopens a delivered task', async () => {
  const task = await finished([world.admin.id]);
  const bulk = await call(member, 'POST', '/tasks/bulk', {
    numbers: [task.number],
    action: { kind: 'move', stageId: world.backlogId, boardId: world.boardId },
  });
  expect(bulk.statusCode, bulk.body).toBe(200);
  expect(bulk.json().refused).toHaveLength(1);
  const play = await call(admin, 'POST', `/tasks/${task.number}/timer/start`);
  expect(play.statusCode).toBe(409);
  expect(play.json().error.code).toBe('already_delivered');
});

test('a locked team closes its boards to reopening too', async () => {
  const task = await finished([world.member.id]);
  const team = await call(admin, 'POST', '/teams', { name: 'Team lock reopening' });
  expect(team.statusCode, team.body).toBe(201);
  const id = team.json().id;
  expect(
    (await call(admin, 'POST', `/boards/${world.boardId}/teams`, { teamId: id })).statusCode,
  ).toBe(201);
  expect((await call(admin, 'PATCH', `/teams/${id}`, { isLocked: true })).statusCode).toBe(200);
  try {
    const options = await call(member, 'GET', `/tasks/${task.number}/reopen-options`);
    expect(options.statusCode, options.body).toBe(200);
    expect(options.json().requiresBoardChange).toBe(true);
    expect(options.json().boards.map((board: { id: string }) => board.id)).not.toContain(
      world.boardId,
    );
    expect(
      (await call(member, 'POST', `/tasks/${task.number}/move`, { stageId: world.backlogId }))
        .statusCode,
    ).toBe(422);
  } finally {
    await call(admin, 'PATCH', `/teams/${id}`, { isLocked: false });
    await call(admin, 'DELETE', `/boards/${world.boardId}/teams/${id}`);
  }
});
