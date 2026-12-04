// Each person's own order of their tasks ("Tarefas para mim" › Por prioridade on Eu, Runrun.it's
// priority list): kept in `personal_task_priorities`, replaced whole through a command that writes
// its event. Tasks the person cannot see are dropped, never stored and never shown; nobody reads
// or sets someone else's order.
import { boardMembers, events, personalTaskPriorities, tasks, type Db } from '@rr/db';
import { MAX_TASK_PRIORITIES } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { setMyTaskPriorities } from '../commands/task-priorities.js';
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
let otherCompanyCookie: string;
let projectId: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  otherCompanyCookie = await loginAs(app, otherAdmin);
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
    headers: cookie === '' ? {} : { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

/** A fresh manager with a board of their own and `count` tasks on it, assigned to them. */
async function managerWithTasks(count: number) {
  const user = await createTestUser(db, admin, { role: 'manager' });
  const cookie = await loginAs(app, user);
  const board = await call(cookie, 'POST', '/boards', { name: `Quadro de ${user.id}` });
  expect(board.status).toBe(201);
  const numbers: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const task = await call(cookie, 'POST', '/tasks', {
      boardId: board.body.id,
      projectId,
      title: `Tarefa ${index + 1}`,
      assigneeIds: [user.id],
    });
    expect(task.status).toBe(201);
    numbers.push(task.body.number);
  }
  return { user, cookie, boardId: board.body.id as string, numbers };
}

async function savedOrder(cookie: string): Promise<number[]> {
  const res = await call(cookie, 'GET', '/me/task-priorities');
  expect(res.status).toBe(200);
  return res.body.taskNumbers;
}

function priorityEvents(userId: string) {
  return db
    .select()
    .from(events)
    .where(
      and(
        eq(events.entityType, 'user'),
        eq(events.entityId, userId),
        eq(events.type, 'user.task_priorities_set'),
      ),
    )
    .orderBy(asc(events.seq));
}

async function taskIdOf(number: number): Promise<string> {
  const [row] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.companyId, admin.companyId), eq(tasks.number, number)));
  return row!.id;
}

test('a person starts with no order of their own', async () => {
  const { cookie } = await managerWithTasks(0);
  expect(await savedOrder(cookie)).toEqual([]);
});

test('saving an order keeps it, in that order, with an event', async () => {
  const { user, cookie, numbers } = await managerWithTasks(3);
  const [first, second, third] = numbers as [number, number, number];

  const res = await call(cookie, 'PUT', '/me/task-priorities', {
    taskNumbers: [third, first, second],
  });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ taskNumbers: [third, first, second] });
  expect(await savedOrder(cookie)).toEqual([third, first, second]);
  const rows = await priorityEvents(user.id);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.payload).toEqual({
    before: { taskIds: [] },
    after: { taskIds: [await taskIdOf(third), await taskIdOf(first), await taskIdOf(second)] },
  });
});

test('a new order replaces the old one whole', async () => {
  const { user, cookie, numbers } = await managerWithTasks(3);
  const [first, second, third] = numbers as [number, number, number];
  await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: [first, second, third] });

  await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: [second, first] });

  expect(await savedOrder(cookie)).toEqual([second, first]);
  const rows = await priorityEvents(user.id);
  expect(rows).toHaveLength(2);
  expect(rows[1]!.payload).toEqual({
    before: { taskIds: [await taskIdOf(first), await taskIdOf(second), await taskIdOf(third)] },
    after: { taskIds: [await taskIdOf(second), await taskIdOf(first)] },
  });
});

test('saving the same order again changes nothing and writes no event', async () => {
  const { user, cookie, numbers } = await managerWithTasks(2);
  await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: numbers });

  const again = await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: numbers });

  expect(again.status).toBe(200);
  expect(await priorityEvents(user.id)).toHaveLength(1);
});

test('an empty list clears the order', async () => {
  const { cookie, numbers } = await managerWithTasks(2);
  await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: numbers });

  const res = await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: [] });

  expect(res.body).toEqual({ taskNumbers: [] });
  expect(await savedOrder(cookie)).toEqual([]);
});

test('tasks the person cannot see, or that do not exist, are dropped and never stored', async () => {
  const owner = await managerWithTasks(1);
  const someoneElse = await managerWithTasks(1);
  const hidden = someoneElse.numbers[0]!;
  const own = owner.numbers[0]!;

  const res = await call(owner.cookie, 'PUT', '/me/task-priorities', {
    taskNumbers: [hidden, own, 999_999],
  });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ taskNumbers: [own] });
  const stored = await db
    .select({ taskId: personalTaskPriorities.taskId })
    .from(personalTaskPriorities)
    .where(eq(personalTaskPriorities.userId, owner.user.id));
  expect(stored).toEqual([{ taskId: await taskIdOf(own) }]);
});

test('a task of another company is dropped like a task that does not exist', async () => {
  const { numbers } = await managerWithTasks(1);

  const res = await call(otherCompanyCookie, 'PUT', '/me/task-priorities', {
    taskNumbers: numbers,
  });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ taskNumbers: [] });
});

test('a task the person stops seeing drops out of the order they read back', async () => {
  const owner = await managerWithTasks(1);
  const member = await createTestUser(db, admin, { role: 'member' });
  const memberCookie = await loginAs(app, member);
  await call(owner.cookie, 'POST', `/boards/${owner.boardId}/members`, { userId: member.id });
  const shared = owner.numbers[0]!;
  await call(memberCookie, 'PUT', '/me/task-priorities', { taskNumbers: [shared] });
  expect(await savedOrder(memberCookie)).toEqual([shared]);

  // There is no "remove board member" command yet; this is what one would do.
  await db
    .delete(boardMembers)
    .where(and(eq(boardMembers.boardId, owner.boardId), eq(boardMembers.userId, member.id)));

  expect(await savedOrder(memberCookie)).toEqual([]);
});

test('each person has their own order', async () => {
  const first = await managerWithTasks(2);
  const second = await managerWithTasks(0);
  const [a, b] = first.numbers as [number, number];
  await call(first.cookie, 'PUT', '/me/task-priorities', { taskNumbers: [b, a] });

  // The second person cannot see the first one's board: their order is their own.
  await call(second.cookie, 'PUT', '/me/task-priorities', { taskNumbers: [] });

  expect(await savedOrder(second.cookie)).toEqual([]);
  expect(await savedOrder(first.cookie)).toEqual([b, a]);
});

test('an admin who sees the tasks still cannot change another person’s order', async () => {
  const owner = await managerWithTasks(2);
  const adminCookie = await loginAs(app, admin);
  const [a, b] = owner.numbers as [number, number];
  await call(owner.cookie, 'PUT', '/me/task-priorities', { taskNumbers: [a, b] });

  // The admin's PUT only ever writes the admin's own order: the route has no person in it.
  await call(adminCookie, 'PUT', '/me/task-priorities', { taskNumbers: [b, a] });

  expect(await savedOrder(owner.cookie)).toEqual([a, b]);
  expect(await savedOrder(adminCookie)).toEqual([b, a]);
});

test('delivered and unassigned tasks keep their place without breaking anything', async () => {
  const { cookie, boardId, numbers } = await managerWithTasks(2);
  const [delivered, unassigned] = numbers as [number, number];
  await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: [unassigned, delivered] });
  const doneStage = await call(cookie, 'POST', `/boards/${boardId}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });

  const moved = await call(cookie, 'POST', `/tasks/${delivered}/move`, {
    stageId: doneStage.body.id,
  });
  const current = await call(cookie, 'GET', `/tasks/${unassigned}`);
  const changed = await call(cookie, 'PATCH', `/tasks/${unassigned}`, {
    expectedVersion: current.body.version,
    assigneeIds: [],
  });

  expect(moved.status).toBe(200);
  expect(changed.status).toBe(200);
  expect(await savedOrder(cookie)).toEqual([unassigned, delivered]);
  const again = await call(cookie, 'PUT', '/me/task-priorities', {
    taskNumbers: [delivered, unassigned],
  });
  expect(again.body).toEqual({ taskNumbers: [delivered, unassigned] });
});

test('the list is bounded, and has no repeats', async () => {
  const { cookie, numbers } = await managerWithTasks(1);
  const tooMany = Array.from({ length: MAX_TASK_PRIORITIES + 1 }, (_, index) => index + 1);

  expect((await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: tooMany })).status).toBe(
    400,
  );
  expect(
    (await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: [numbers[0], numbers[0]] }))
      .status,
  ).toBe(400);
  expect((await call(cookie, 'PUT', '/me/task-priorities', { taskNumbers: [0] })).status).toBe(400);
});

test('without a login both routes are 401', async () => {
  expect((await call('', 'GET', '/me/task-priorities')).status).toBe(401);
  expect((await call('', 'PUT', '/me/task-priorities', { taskNumbers: [] })).status).toBe(401);
});

test('only a person has an order: an API token or the importer is refused', async () => {
  const actor = {
    kind: 'service' as const,
    id: 'token-1',
    companyId: admin.companyId,
    userId: null,
    role: null,
  };

  await expect(
    executeCommand(db, { actor, now: new Date() }, setMyTaskPriorities, { taskNumbers: [] }),
  ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
});
