// Every task belongs to a project (owner decision 2026-12-04, docs/features.md "Projeto obrigatório"):
// the API refuses a task without one and refuses to take a task's project away. Tasks made by the
// app from another task (a follow-up, a clone) take that task's project. Tasks already saved without
// a project (older data, the Runrun.it import) stay as they are and can still be edited.
import { tasks, taskTypes, type Db } from '@rr/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { createTask } from '../commands/tasks.js';
import {
  actorFor,
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let cookie: string;
let boardId: string;
let doneStageId: string;
let backlogId: string;
let projectId: string;
let otherProjectId: string;
let devTypeId: string;
let reviewTypeId: string;

type Reply = { status: number; body: any };

async function call(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  payload?: object,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function ok(method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object) {
  const res = await call(method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

/** A task saved before projects were required: made with one, then its project taken away. */
async function taskWithoutProject(title: string, extra: object = {}) {
  const task = await ok('POST', '/tasks', { boardId, projectId, title, ...extra });
  await db.update(tasks).set({ projectId: null }).where(eq(tasks.id, task.id));
  return task as { id: string; number: number; chain: { followups: { id: string }[] } };
}

async function projectOf(taskId: string): Promise<string | null> {
  const [row] = await db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  return row!.projectId;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  cookie = await loginAs(app, admin);

  const board = await ok('POST', '/boards', { name: 'Produto' });
  boardId = board.id;
  backlogId = board.stages[0].id;
  doneStageId = (
    await ok('POST', `/boards/${boardId}/stages`, { name: 'Entregue', timeBehaviour: 'done' })
  ).id;
  const client = await ok('POST', '/clients', { name: 'Cliente Exemplo' });
  projectId = (await ok('POST', '/projects', { clientId: client.id, name: 'Portal' })).id;
  otherProjectId = (await ok('POST', '/projects', { clientId: client.id, name: 'Aplicativo' })).id;
  const typeRows = await db
    .insert(taskTypes)
    .values([
      { companyId: admin.companyId, name: 'Desenvolvimento', isChainable: false },
      { companyId: admin.companyId, name: 'Revisão', shortName: 'REVISÃO', isChainable: true },
    ])
    .returning();
  devTypeId = typeRows[0]!.id;
  reviewTypeId = typeRows[1]!.id;
});

afterAll(async () => {
  await t.close();
});

describe('creating a task', () => {
  test('without a project → 400 validation on projectId', async () => {
    const res = await call('POST', '/tasks', { boardId, title: 'Sem projeto' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation');
    expect(res.body.error.details.issues[0]).toMatchObject({
      path: 'projectId',
      message: 'Every task belongs to a project',
    });
  });

  test('with the project set to null → 400 validation on projectId', async () => {
    const res = await call('POST', '/tasks', { boardId, title: 'Projeto nulo', projectId: null });

    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].path).toBe('projectId');
  });

  test('with a project → created in it', async () => {
    const task = await ok('POST', '/tasks', { boardId, title: 'Com projeto', projectId });

    expect(task.projectId).toBe(projectId);
  });

  test('the command itself refuses a task without a project when nothing gives it one', async () => {
    const run = executeCommand(db, { actor: actorFor(admin), now: new Date() }, createTask, {
      boardId,
      title: 'Direto no comando',
      projectId: null,
    });

    await expect(run).rejects.toMatchObject({
      code: 'validation',
      details: { issues: [{ path: 'projectId' }] },
    });
  });
});

describe('changing a task’s project', () => {
  test('taking the project away → 400 validation, and the task keeps its project', async () => {
    const task = await ok('POST', '/tasks', { boardId, title: 'Fica no projeto', projectId });

    const res = await call('PATCH', `/tasks/${task.number}`, { projectId: null });

    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].path).toBe('projectId');
    expect(await projectOf(task.id)).toBe(projectId);
  });

  test('moving it to another project still works', async () => {
    const task = await ok('POST', '/tasks', { boardId, title: 'Muda de projeto', projectId });

    const moved = await ok('PATCH', `/tasks/${task.number}`, { projectId: otherProjectId });

    expect(moved.projectId).toBe(otherProjectId);
  });

  test('in bulk, taking the project away → 400 validation and no task changes', async () => {
    const task = await ok('POST', '/tasks', { boardId, title: 'Em lote', projectId });

    const res = await call('POST', '/tasks/bulk', {
      numbers: [task.number],
      action: { kind: 'setProject', projectId: null },
    });

    expect(res.status).toBe(400);
    expect(await projectOf(task.id)).toBe(projectId);
  });
});

describe('a task saved without a project', () => {
  test('stays without one and its other fields still change', async () => {
    const task = await taskWithoutProject('Antiga');

    const edited = await ok('PATCH', `/tasks/${task.number}`, { title: 'Antiga, renomeada' });

    expect(edited).toMatchObject({ title: 'Antiga, renomeada', projectId: null });
  });

  test('can be given a project', async () => {
    const task = await taskWithoutProject('Antiga que ganha projeto');

    const edited = await ok('PATCH', `/tasks/${task.number}`, { projectId });

    expect(edited.projectId).toBe(projectId);
  });
});

describe('tasks the app makes from another task', () => {
  const chain = () => ({ typeId: devTypeId, followups: [{ typeId: reviewTypeId }] });

  test('a follow-up takes its main task’s project', async () => {
    const main = await ok('POST', '/tasks', { boardId, title: 'Principal', projectId, ...chain() });
    await ok('POST', `/tasks/${main.number}/move`, { stageId: doneStageId });

    const followup = await ok('POST', `/followups/${main.chain.followups[0]!.id}/create`);

    expect(followup.projectId).toBe(projectId);
  });

  test('a follow-up of a main task without a project is still created, without one', async () => {
    const main = await taskWithoutProject('Principal antiga', chain());
    await ok('POST', `/tasks/${main.number}/move`, { stageId: doneStageId });

    const followup = await ok('POST', `/followups/${main.chain.followups[0]!.id}/create`);

    expect(followup.projectId).toBeNull();
  });

  test('a clone takes the original’s project, also when it has none', async () => {
    const withProject = await ok('POST', '/tasks', { boardId, title: 'Original', projectId });
    const withoutProject = await taskWithoutProject('Original antiga');

    const clone = await ok('POST', `/tasks/${withProject.number}/clone`, {
      boardId,
      stageId: backlogId,
    });
    const oldClone = await ok('POST', `/tasks/${withoutProject.number}/clone`, {
      boardId,
      stageId: backlogId,
    });

    expect(clone.projectId).toBe(projectId);
    expect(oldClone.projectId).toBeNull();
  });
});
