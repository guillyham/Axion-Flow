// Choices follow the full result scope, honour access, and support adding another facet value.
import { clients, projects } from '@rr/db';
import { newId, type TaskFilterOptions, type TaskFilterOptionsRequest } from '@rr/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { updateBoard } from '../commands/board-admin.js';
import { addBoardTeam } from '../commands/board-teams.js';
import { addBoardMember, createBoard, createStage } from '../commands/boards.js';
import { moveTask } from '../commands/tasks.js';
import { createTag, setTaskTags } from '../commands/tags.js';
import { createTeam, updateTeam } from '../commands/teams.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

let app: TestApp;
let world: TaskWorld;
let cookie: string;
let laterBoard: string;
let doneBoard: string;
let privateBoard: string;
let secretTag: string;
let project: string;

beforeAll(async () => {
  app = await buildTestApp();
  world = await createTaskWorld(app.db);
  cookie = await loginAs(app.app, world.member);
  const client = newId();
  project = newId();
  await app.db
    .insert(clients)
    .values({ id: client, companyId: world.admin.companyId, name: 'Scope client' });
  await app.db.insert(projects).values({
    id: project,
    companyId: world.admin.companyId,
    clientId: client,
    name: 'Scope project',
  });
  for (let index = 0; index < 31; index++)
    await world.newTask({
      title: `Scope first ${index}`,
      projectId: project,
      typeId: world.revisaoTypeId,
      assigneeIds: [world.member.id],
    });
  const later = await world.run(createBoard, { name: 'Beyond first page' });
  laterBoard = later.board.id;
  await world.run(addBoardMember, { boardId: laterBoard, userId: world.member.id });
  await world.newTask({
    boardId: laterBoard,
    title: 'Scope later',
    typeId: world.testeTypeId,
    assigneeIds: [world.member.id],
  });
  const done = await world.run(createBoard, { name: 'Only completed' });
  doneBoard = done.board.id;
  await world.run(addBoardMember, { boardId: doneBoard, userId: world.member.id });
  const stage = await world.run(createStage, {
    boardId: doneBoard,
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const task = await world.newTask({
    boardId: doneBoard,
    title: 'Finished scope',
    assigneeIds: [world.member.id],
  });
  await world.run(moveTask, { number: task.number, stageId: stage.id });
  const hidden = await world.run(createBoard, { name: 'Secret board' });
  privateBoard = hidden.board.id;
  const hiddenTask = await world.newTask({
    boardId: privateBoard,
    title: 'Secret task',
    assigneeIds: [world.admin.id],
  });
  const tag = await world.run(createTag, { name: 'Secret tag' });
  secretTag = tag.id;
  await world.run(setTaskTags, { number: hiddenTask.number, tagIds: [secretTag] });
});
afterAll(async () => app.close());

async function options(request: TaskFilterOptionsRequest = {}) {
  const { scope = {}, filters = {}, ...table } = request;
  const query = new URLSearchParams({
    scope: JSON.stringify(scope),
    filters: JSON.stringify(filters),
    ...table,
  });
  const response = await app.app.inject({
    method: 'GET',
    url: `/api/v1/tasks/filter-options?${query}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<TaskFilterOptions>();
}
const ids = (choices: { id: string }[]) => choices.map((choice) => choice.id);

test('open, delivered and creator scopes select different boards across every page', async () => {
  const open = await options({ scope: { assignedTo: world.member.id, stageKind: 'open' } });
  expect(ids(open.boardIds).sort()).toEqual([world.boardId, laterBoard].sort());
  const done = await options({ scope: { assignedTo: world.member.id, stageKind: 'done' } });
  expect(ids(done.boardIds)).toEqual([doneBoard]);
  const created = await options({ scope: { createdBy: world.member.id } });
  expect(created.boardIds).toEqual([]);
});
test('a facet ignores itself but narrows the choices of other fields', async () => {
  const response = await options({
    scope: { assignedTo: world.member.id, stageKind: 'open' },
    filters: { boardIds: world.boardId },
  });
  expect(ids(response.boardIds)).toContain(laterBoard);
  expect(ids(response.typeIds)).toEqual([world.revisaoTypeId]);
  const later = await options({
    scope: { assignedTo: world.member.id, stageKind: 'open' },
    filters: { boardIds: laterBoard },
  });
  expect(ids(later.typeIds)).toEqual([world.testeTypeId]);
  // The later board's only task is in the world's project, so the scope project is not offered.
  expect(ids(later.projectIds)).toEqual([world.projectId]);
});
test('project, table status and table search reuse the result constraints', async () => {
  const response = await options({
    scope: { projectIds: project },
    tableFilter: 'open',
    tableSearch: 'Scope first',
  });
  expect(ids(response.boardIds)).toEqual([world.boardId]);
  expect(ids(response.projectIds)).toEqual([project]);
  expect(
    (await options({ scope: { projectIds: project }, tableFilter: 'delivered' })).boardIds,
  ).toEqual([]);
});
test('private tasks cannot leak board/tag names, even through guessed selections', async () => {
  const response = await options();
  expect(ids(response.boardIds)).not.toContain(privateBoard);
  expect(ids(response.tagIds)).not.toContain(secretTag);
  expect((await options({ scope: { assignedTo: world.admin.id } })).boardIds).toEqual([]);
  const guessed = await options({ filters: { boardIds: privateBoard, tagIds: secretTag } });
  expect(JSON.stringify(guessed)).not.toContain('Secret');
  const hiddenScope = await options({ scope: { boardIds: privateBoard } });
  expect(Object.values(hiddenScope).every((choices) => choices.length === 0)).toBe(true);
});
// Regression: the shared filter panel listed locked boards by name only, so the "(Bloqueado)"
// marker the Eu board filter gave them (76581e0) was lost when the panel replaced that filter.
test('board choices say which boards are locked, by the board itself or by its team', async () => {
  const lockedBoard = (await world.run(createBoard, { name: 'Locked itself' })).board.id;
  const teamLockedBoard = (await world.run(createBoard, { name: 'Locked by team' })).board.id;
  for (const boardId of [lockedBoard, teamLockedBoard]) {
    await world.run(addBoardMember, { boardId, userId: world.member.id });
    await world.newTask({ boardId, title: 'Old work', assigneeIds: [world.member.id] });
  }
  await world.run(updateBoard, { id: lockedBoard, changes: { isLocked: true } });
  const team = await world.run(createTeam, { name: 'Closed team' });
  await world.run(addBoardTeam, { boardId: teamLockedBoard, teamId: team.id });
  await world.run(updateTeam, { id: team.id, changes: { isLocked: true } });

  const { boardIds } = await options({ scope: { assignedTo: world.member.id } });

  const lockedById = Object.fromEntries(boardIds.map((board) => [board.id, board.isLocked]));
  expect(lockedById[lockedBoard]).toBe(true);
  expect(lockedById[teamLockedBoard]).toBe(true);
  expect(lockedById[world.boardId]).toBe(false);
});
test('filter choices require authentication', async () => {
  expect(
    (await app.app.inject({ method: 'GET', url: '/api/v1/tasks/filter-options' })).statusCode,
  ).toBe(401);
});
