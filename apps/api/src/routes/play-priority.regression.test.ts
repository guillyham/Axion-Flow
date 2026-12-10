// What play does to the person's own order (Eu › Tarefas para mim › Por prioridade). Owner,
// 2026-12-10: "play on task 5 > goes to 1 > pause it stays in 1", as a setting next to the way
// built on 2026-12-09. `priorityOnPlay` in the person's preferences:
// - "staysFirst" (Fica em primeiro, the default): play puts the task at the top of the saved
//   order, through the same save and event a drag uses (`user.task_priorities_set`), so it stays
//   first after pause and the others move down one;
// - "returnsToPlace" (Volta ao lugar): play changes nothing saved; Eu only shows the running task
//   first while it runs.
import { events, type Db } from '@rr/db';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let projectId: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

/** A fresh manager with a board of their own and five tasks on it, assigned to them. */
async function personWithFiveTasks() {
  const user = await createTestUser(db, admin, { role: 'manager' });
  const cookie = await loginAs(app, user);
  const board = await call(cookie, 'POST', '/boards', { name: `Quadro de ${user.id}` });
  expect(board.status).toBe(201);
  const numbers: number[] = [];
  for (let index = 0; index < 5; index += 1) {
    const task = await call(cookie, 'POST', '/tasks', {
      boardId: board.body.id,
      projectId,
      title: `Tarefa ${index + 1}`,
      assigneeIds: [user.id],
    });
    expect(task.status).toBe(201);
    numbers.push(task.body.number);
  }
  return { user, cookie, numbers };
}

async function savedOrder(cookie: string): Promise<number[]> {
  const res = await call(cookie, 'GET', '/me/task-priorities');
  expect(res.status).toBe(200);
  return res.body.taskNumbers;
}

async function saveOrder(cookie: string, taskNumbers: number[]) {
  const res = await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers });
  expect(res.status).toBe(200);
}

const play = (cookie: string, number: number) =>
  call(cookie, 'POST', `/tasks/${number}/timer/start`);
const pause = (cookie: string, number: number) =>
  call(cookie, 'POST', `/tasks/${number}/timer/pause`);

function priorityEvents(user: TestUser) {
  return db
    .select()
    .from(events)
    .where(
      and(
        eq(events.entityType, 'user'),
        eq(events.entityId, user.id),
        eq(events.type, 'user.task_priorities_set'),
      ),
    )
    .orderBy(asc(events.seq));
}

describe('the preference', () => {
  test('is "Fica em primeiro" until the person chooses, and saves either way', async () => {
    const { cookie } = await personWithFiveTasks();
    const me = async () => (await call(cookie, 'GET', '/auth/me')).body.preferences;
    expect((await me()).priorityOnPlay).toBe('staysFirst');

    const saved = await call(cookie, 'PATCH', '/me/preferences', {
      priorityOnPlay: 'returnsToPlace',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.priorityOnPlay).toBe('returnsToPlace');
    expect((await me()).priorityOnPlay).toBe('returnsToPlace');

    await call(cookie, 'PATCH', '/me/preferences', { priorityOnPlay: 'staysFirst' });
    expect((await me()).priorityOnPlay).toBe('staysFirst');
  });

  test('takes only its two choices', async () => {
    const { cookie } = await personWithFiveTasks();
    const res = await call(cookie, 'PATCH', '/me/preferences', { priorityOnPlay: 'sideways' });
    expect(res.status).toBe(400);
  });
});

describe('"Fica em primeiro"', () => {
  test('play on task 5 puts it first, and pause leaves it first', async () => {
    const { cookie, numbers } = await personWithFiveTasks();
    await saveOrder(cookie, numbers);
    const [one, two, three, four, five] = numbers as [number, number, number, number, number];

    expect((await play(cookie, five)).status).toBe(200);
    expect(await savedOrder(cookie)).toEqual([five, one, two, three, four]);

    expect((await pause(cookie, five)).status).toBe(200);
    expect(await savedOrder(cookie)).toEqual([five, one, two, three, four]);
  });

  test('the reorder is the drag’s own event, before and after', async () => {
    const { user, cookie, numbers } = await personWithFiveTasks();
    await saveOrder(cookie, numbers);
    const before = (await priorityEvents(user)).length;

    await play(cookie, numbers[3]!);

    const written = (await priorityEvents(user)).slice(before);
    expect(written).toHaveLength(1);
    const payload = written[0]!.payload as {
      before: { taskIds: string[] };
      after: { taskIds: string[] };
    };
    expect(payload.after.taskIds).toHaveLength(5);
    expect(payload.after.taskIds[0]).toBe(payload.before.taskIds[3]);
    expect(payload.after.taskIds.slice(1)).toEqual([
      ...payload.before.taskIds.slice(0, 3),
      payload.before.taskIds[4],
    ]);
  });

  test('a task with no place of its own yet goes first, ahead of the ones placed', async () => {
    const { cookie, numbers } = await personWithFiveTasks();
    await saveOrder(cookie, [numbers[0]!, numbers[1]!]);

    await play(cookie, numbers[4]!);

    expect(await savedOrder(cookie)).toEqual([numbers[4], numbers[0], numbers[1]]);
  });

  test('play on the task already first writes nothing', async () => {
    const { user, cookie, numbers } = await personWithFiveTasks();
    await saveOrder(cookie, numbers);
    const before = (await priorityEvents(user)).length;

    await play(cookie, numbers[0]!);

    expect(await savedOrder(cookie)).toEqual(numbers);
    expect(await priorityEvents(user)).toHaveLength(before);
  });

  test('play on another task moves that one first in turn', async () => {
    const { cookie, numbers } = await personWithFiveTasks();
    await saveOrder(cookie, numbers);
    const [one, two, three, four, five] = numbers as [number, number, number, number, number];

    await play(cookie, five);
    await play(cookie, three);

    expect(await savedOrder(cookie)).toEqual([three, five, one, two, four]);
  });
});

describe('"Volta ao lugar"', () => {
  test('play and pause leave the saved order as it was, with no event', async () => {
    const { user, cookie, numbers } = await personWithFiveTasks();
    await call(cookie, 'PATCH', '/me/preferences', { priorityOnPlay: 'returnsToPlace' });
    await saveOrder(cookie, numbers);
    const before = (await priorityEvents(user)).length;

    await play(cookie, numbers[4]!);
    expect(await savedOrder(cookie)).toEqual(numbers);
    await pause(cookie, numbers[4]!);

    expect(await savedOrder(cookie)).toEqual(numbers);
    expect(await priorityEvents(user)).toHaveLength(before);
  });
});
