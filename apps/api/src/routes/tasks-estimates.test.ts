// A task's estimate and Runrun.it's "ongoing" tasks, through the REST API: set on create, changed
// on edit, each change written as a `task.updated` event. An ongoing task never has an estimate.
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
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let cookie: string;
let boardId: string;
let projectId: string;

type Reply = { status: number; body: any };

async function call(method: 'POST' | 'PATCH' | 'GET', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.json() } as Reply;
}

async function newTask(fields: object = {}): Promise<any> {
  const res = await call('POST', '/tasks', { boardId, projectId, title: 'Tarefa', ...fields });
  expect(res.status).toBe(201);
  return res.body;
}

async function eventsOf(taskId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, taskId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  boardId = (await call('POST', '/boards', { name: 'Produto' })).body.id;
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('creating a task', () => {
  test('a task made without either has no estimate and is not ongoing', async () => {
    const task = await newTask();

    expect(task).toMatchObject({ estimateMinutes: null, isOngoing: false });
  });

  test('a task made with an estimate keeps it, and task.created records it', async () => {
    const task = await newTask({ estimateMinutes: 90 });

    expect(task).toMatchObject({ estimateMinutes: 90, isOngoing: false });
    const [created] = await eventsOf(task.id);
    expect(created!.payload).toMatchObject({ after: { estimateMinutes: 90, isOngoing: false } });
  });

  test('an ongoing task is made without an estimate', async () => {
    const task = await newTask({ isOngoing: true });

    expect(task).toMatchObject({ estimateMinutes: null, isOngoing: true });
    const shown = await call('GET', `/tasks/${task.number}`);
    expect(shown.body).toMatchObject({ estimateMinutes: null, isOngoing: true });
  });

  test.each([
    ['an estimate and ongoing together', { estimateMinutes: 60, isOngoing: true }],
    ['an estimate of zero minutes', { estimateMinutes: 0 }],
    ['a negative estimate', { estimateMinutes: -30 }],
    ['an estimate in fractions of a minute', { estimateMinutes: 12.5 }],
  ])('%s is refused with 400', async (_case, fields) => {
    const res = await call('POST', '/tasks', { boardId, projectId, title: 'Errada', ...fields });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation');
  });
});

describe('editing a task', () => {
  test('setting an estimate writes it as a task.updated change', async () => {
    const task = await newTask();

    const res = await call('PATCH', `/tasks/${task.number}`, { estimateMinutes: 45 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ estimateMinutes: 45, isOngoing: false });
    const updated = (await eventsOf(task.id)).at(-1)!;
    expect(updated.type).toBe('task.updated');
    expect(updated.payload).toEqual({
      before: { estimateMinutes: null },
      after: { estimateMinutes: 45 },
    });
  });

  test('making a task ongoing clears its estimate, both in one event', async () => {
    const task = await newTask({ estimateMinutes: 120 });

    const res = await call('PATCH', `/tasks/${task.number}`, { isOngoing: true });

    expect(res.body).toMatchObject({ estimateMinutes: null, isOngoing: true });
    expect((await eventsOf(task.id)).at(-1)!.payload).toEqual({
      before: { estimateMinutes: 120, isOngoing: false },
      after: { estimateMinutes: null, isOngoing: true },
    });
  });

  test('giving an ongoing task an estimate makes it no longer ongoing', async () => {
    const task = await newTask({ isOngoing: true });

    const res = await call('PATCH', `/tasks/${task.number}`, { estimateMinutes: 30 });

    expect(res.body).toMatchObject({ estimateMinutes: 30, isOngoing: false });
    expect((await eventsOf(task.id)).at(-1)!.payload).toEqual({
      before: { estimateMinutes: null, isOngoing: true },
      after: { estimateMinutes: 30, isOngoing: false },
    });
  });

  test('clearing the estimate leaves the task without one and not ongoing', async () => {
    const task = await newTask({ estimateMinutes: 15 });

    const res = await call('PATCH', `/tasks/${task.number}`, { estimateMinutes: null });

    expect(res.body).toMatchObject({ estimateMinutes: null, isOngoing: false });
  });

  test('sending the estimate it already has writes no event', async () => {
    const task = await newTask({ estimateMinutes: 15 });
    const before = (await eventsOf(task.id)).length;

    const res = await call('PATCH', `/tasks/${task.number}`, { estimateMinutes: 15 });

    expect(res.status).toBe(200);
    expect(await eventsOf(task.id)).toHaveLength(before);
  });

  test('an estimate and ongoing in the same edit are refused with 400', async () => {
    const task = await newTask();

    const res = await call('PATCH', `/tasks/${task.number}`, {
      estimateMinutes: 30,
      isOngoing: true,
    });

    expect(res.status).toBe(400);
  });
});
