// A finished task (in a `done` stage: delivered or aborted) is read-only until it is reopened,
// and every reopening is recorded with who, when, from and to which stage, and why.
import { events, type Db } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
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
let projectId: string;
let backlog: { id: string };
let doing: { id: string };
let review: { id: string };
let delivered: { id: string };
let aborted: { id: string };

type Reply = { status: number; body: any };

async function call(method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() } as Reply;
}

async function newStage(name: string, timeBehaviour: string, isAborted = false) {
  const { status, body } = await call('POST', `/boards/${boardId}/stages`, {
    name,
    timeBehaviour,
    isAborted,
  });
  expect(status).toBe(201);
  return body as { id: string };
}

/** A new task, moved into `stageId`. */
async function taskIn(stageId: string, title = 'Ajustar o relatório'): Promise<any> {
  const created = await call('POST', '/tasks', { boardId, projectId, title });
  expect(created.status).toBe(201);
  const moved = await call('POST', `/tasks/${created.body.number}/move`, { stageId });
  expect(moved.status).toBe(200);
  return moved.body;
}

async function eventsOf(taskId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, taskId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function reopenings(taskId: string) {
  return (await eventsOf(taskId)).filter((event) => event.type === 'task.reopened');
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  cookie = await loginAs(app, admin);
  const board = await call('POST', '/boards', { name: 'Suporte' });
  expect(board.status).toBe(201);
  boardId = board.body.id;
  backlog = board.body.stages[0];
  doing = await newStage('Fazendo', 'counting');
  review = await newStage('Revisão', 'paused');
  delivered = await newStage('Entregue', 'done');
  aborted = await newStage('Abortada', 'done', true);
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('a finished task is read-only', () => {
  test('a delivered task refuses a new description with task_finished', async () => {
    const task = await taskIn(delivered.id);

    const { status, body } = await call('PATCH', `/tasks/${task.number}`, {
      description: '<p>Outra coisa</p>',
    });

    expect(status).toBe(409);
    expect(body.error.code).toBe('task_finished');
    const reread = await call('GET', `/tasks/${task.number}`);
    expect(reread.body.description).toBeNull();
  });

  test('an aborted task counts as finished', async () => {
    const task = await taskIn(aborted.id);

    const { status, body } = await call('PATCH', `/tasks/${task.number}`, { title: 'Novo título' });

    expect(status).toBe(409);
    expect(body.error.code).toBe('task_finished');
  });

  test.each([
    ['title', { title: 'Outro título' }],
    ['estimate', { estimateMinutes: 90 }],
    ['ongoing', { isOngoing: true }],
    ['start date', { desiredStartAt: '2026-12-01T12:00:00.000Z' }],
    ['due date', { desiredDueAt: '2026-12-02T12:00:00.000Z' }],
  ])('the %s is locked too', async (_field, changes) => {
    const task = await taskIn(delivered.id);

    const { status, body } = await call('PATCH', `/tasks/${task.number}`, changes);

    expect(status).toBe(409);
    expect(body.error.code).toBe('task_finished');
  });

  test('assignees stay open, and comments too', async () => {
    const task = await taskIn(delivered.id);

    const assigned = await call('PATCH', `/tasks/${task.number}`, { assigneeIds: [admin.id] });
    const comment = await call('POST', `/tasks/${task.number}/comments`, {
      body: 'Ficou ótimo.',
    });

    expect(assigned.status).toBe(200);
    expect(comment.status).toBe(201);
  });

  // Regression (owner report, 2026-12-03): delivered tasks could be marked urgent.
  test('a delivered task cannot be made urgent', async () => {
    const task = await taskIn(delivered.id);

    const { status, body } = await call('PATCH', `/tasks/${task.number}`, { isUrgent: true });

    expect(status).toBe(409);
    expect(body.error).toMatchObject({ code: 'task_finished', details: { fields: ['isUrgent'] } });
    expect((await call('GET', `/tasks/${task.number}`)).body.isUrgent).toBe(false);
  });

  test('a task delivered while urgent can still lose its urgency', async () => {
    const created = await call('POST', '/tasks', {
      boardId,
      projectId,
      title: 'Urgente e entregue',
    });
    await call('PATCH', `/tasks/${created.body.number}`, { isUrgent: true });
    await call('POST', `/tasks/${created.body.number}/move`, { stageId: delivered.id });

    const { status, body } = await call('PATCH', `/tasks/${created.body.number}`, {
      isUrgent: false,
    });

    expect(status).toBe(200);
    expect(body.isUrgent).toBe(false);
  });

  test('the task response says whether the task is locked', async () => {
    const open = await taskIn(doing.id);
    const finished = await taskIn(delivered.id);

    expect(open.isLocked).toBe(false);
    expect(finished.isLocked).toBe(true);
    expect((await call('GET', `/tasks/${finished.number}`)).body.isLocked).toBe(true);
  });
});

describe('reopening', () => {
  test('moving a delivered task to an open stage writes task.reopened with its reason', async () => {
    const task = await taskIn(delivered.id);
    const finishedAt = task.enteredStageAt;

    const { status, body } = await call('POST', `/tasks/${task.number}/move`, {
      stageId: doing.id,
      reopenReason: { choice: 'fix_problem', note: 'O botão quebrou no Safari' },
    });

    expect(status).toBe(200);
    expect(body.isLocked).toBe(false);
    const [reopened] = await reopenings(task.id);
    expect(reopened!.actorId).toBe(admin.id);
    expect(reopened!.payload).toEqual({
      fromStageId: delivered.id,
      toStageId: doing.id,
      finishedAt,
      reason: 'fix_problem',
      note: 'O botão quebrou no Safari',
    });
  });

  test('the move and the reopening are written together, the move first', async () => {
    const task = await taskIn(delivered.id);

    await call('POST', `/tasks/${task.number}/move`, { stageId: backlog.id });

    const types = (await eventsOf(task.id)).map((event) => event.type).slice(-2);
    expect(types).toEqual(['task.moved', 'task.reopened']);
  });

  test('a reopening without a reason records none', async () => {
    const task = await taskIn(aborted.id);

    await call('POST', `/tasks/${task.number}/move`, { stageId: review.id });

    const [reopened] = await reopenings(task.id);
    expect(reopened!.payload).toMatchObject({ reason: null, note: null });
  });

  test('a reopened task can be edited again', async () => {
    const task = await taskIn(delivered.id);
    await call('POST', `/tasks/${task.number}/move`, { stageId: doing.id });

    const { status } = await call('PATCH', `/tasks/${task.number}`, { title: 'Corrigido' });

    expect(status).toBe(200);
  });

  test('moving between two open stages is not a reopening', async () => {
    const task = await taskIn(doing.id);

    await call('POST', `/tasks/${task.number}/move`, {
      stageId: review.id,
      reopenReason: { choice: 'misclick' },
    });

    expect(await reopenings(task.id)).toEqual([]);
  });

  test('moving from delivered to aborted is not a reopening', async () => {
    const task = await taskIn(delivered.id);

    await call('POST', `/tasks/${task.number}/move`, { stageId: aborted.id });

    expect(await reopenings(task.id)).toEqual([]);
  });

  test('an unknown reason is refused', async () => {
    const task = await taskIn(delivered.id);

    const { status } = await call('POST', `/tasks/${task.number}/move`, {
      stageId: doing.id,
      reopenReason: { choice: 'preguiça' },
    });

    expect(status).toBe(400);
  });
});
