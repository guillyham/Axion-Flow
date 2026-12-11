// Tarefas recentes: `POST /tasks/:number/opened` records that the person opened a task,
// `GET /me/recent-tasks` lists their last ones, newest first, and `DELETE /me/recent-tasks`
// empties their list. Each person's own; tasks they no longer see leave the list.
import { events, recentTasks, type Db } from '@rr/db';
import { RECENT_TASKS_KEPT } from '@rr/shared';
import { count, eq, sql } from 'drizzle-orm';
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
type Who = 'admin' | 'ana' | 'bruno' | 'otherCompany';
const people = {} as Record<Who, TestUser>;
const cookies = {} as Record<Who, string>;
let board: any;
let projectId: string;

type Reply = { status: number; body: any };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function made(path: string, payload: unknown, who: Who = 'admin'): Promise<any> {
  const res = await call(who, 'POST', path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function newTask(title: string, onBoard = board): Promise<any> {
  return made('/tasks', { boardId: onBoard.id, projectId, title });
}

/** `who` opens the task, a second after the last opening (the test clock stands still). */
async function open(who: Who, number: number): Promise<void> {
  t.clock.advance(1000);
  const res = await call(who, 'POST', `/tasks/${number}/opened`);
  expect(res.status).toBe(204);
}

async function recentNumbers(who: Who): Promise<number[]> {
  const res = await call(who, 'GET', '/me/recent-tasks');
  expect(res.status).toBe(200);
  return res.body.items.map((item: { number: number }) => item.number);
}

async function clear(who: Who): Promise<void> {
  expect((await call(who, 'DELETE', '/me/recent-tasks')).status).toBe(204);
}

async function eventCount(): Promise<number> {
  const [row] = await db.select({ total: count() }).from(events);
  return row!.total;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin: people.admin } = await seedCompany(db));
  people.ana = await createTestUser(db, people.admin, { name: 'Ana Recente' });
  people.bruno = await createTestUser(db, people.admin, { name: 'Bruno Recente' });
  ({ admin: people.otherCompany } = await seedCompany(db, { name: 'Outra Empresa' }));
  for (const who of Object.keys(people) as Who[]) {
    cookies[who] = await loginAs(app, people[who]);
  }
  board = await made('/boards', { name: 'Sprint recente' });
  projectId = await createTestProject(db, people.admin);
  for (const member of [people.ana, people.bruno]) {
    await made(`/boards/${board.id}/members`, { userId: member.id });
  }
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  for (const who of Object.keys(people) as Who[]) await clear(who);
});

describe('recording the tasks a person opens', () => {
  test('lists them newest first, with today’s title, board, stage and type colour', async () => {
    const first = await newTask('Primeira aberta');
    const second = await newTask('Segunda aberta');
    await open('ana', first.number);
    await open('ana', second.number);
    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/v1/tasks/${first.number}`,
      headers: { cookie: cookies.admin },
      payload: { title: 'Primeira, com título novo' },
    });
    expect(renamed.statusCode, renamed.body).toBe(200);

    const res = await call('ana', 'GET', '/me/recent-tasks');

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      {
        number: second.number,
        title: 'Segunda aberta',
        boardName: 'Sprint recente',
        stageName: expect.any(String),
        isDelivered: false,
        typeColor: null,
        openedAt: expect.any(String),
      },
      expect.objectContaining({ number: first.number, title: 'Primeira, com título novo' }),
    ]);
  });

  test('a task opened again moves to the top and is listed once', async () => {
    const first = await newTask('Aberta duas vezes');
    const second = await newTask('Aberta no meio');
    await open('ana', first.number);
    await open('ana', second.number);
    await open('ana', first.number);

    expect(await recentNumbers('ana')).toEqual([first.number, second.number]);
  });

  test(`keeps the last ${RECENT_TASKS_KEPT}: the oldest drops off`, async () => {
    const opened: number[] = [];
    for (let index = 0; index <= RECENT_TASKS_KEPT; index += 1) {
      const task = await newTask(`Limite ${index}`);
      await open('ana', task.number);
      opened.push(task.number);
    }

    const listed = await recentNumbers('ana');

    expect(listed).toHaveLength(RECENT_TASKS_KEPT);
    expect(listed).toEqual(opened.slice(1).reverse());
    const [stored] = await db
      .select({ total: count() })
      .from(recentTasks)
      .where(eq(recentTasks.userId, people.ana.id));
    expect(stored!.total).toBe(RECENT_TASKS_KEPT);
  });

  test('writes no history event', async () => {
    const task = await newTask('Sem evento');
    const before = await eventCount();

    await open('ana', task.number);

    expect(await eventCount()).toBe(before);
  });

  test('a task number that does not exist or is hidden is not recorded: 404 for both alike', async () => {
    const hiddenBoard = await made('/boards', { name: 'Quadro fechado' });
    const hidden = await newTask('Fechada', hiddenBoard);

    const missing = await call('ana', 'POST', '/tasks/999999/opened');
    const notSeen = await call('ana', 'POST', `/tasks/${hidden.number}/opened`);

    expect(missing.status).toBe(404);
    expect(notSeen.status).toBe(404);
    expect(notSeen.body).toEqual(missing.body);
    expect(await recentNumbers('ana')).toEqual([]);
  });

  test('a failure to record still answers 204, and the list is as it was', async () => {
    const kept = await newTask('Guardada antes');
    const failing = await newTask('Falha ao guardar');
    await open('ana', kept.number);
    await db.execute(sql`
      CREATE FUNCTION recent_tasks_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'recording failed on purpose'; END $$`);
    await db.execute(sql`
      CREATE TRIGGER recent_tasks_test_failure BEFORE INSERT OR UPDATE ON recent_tasks
      FOR EACH ROW EXECUTE FUNCTION recent_tasks_test_failure()`);
    try {
      const res = await call('ana', 'POST', `/tasks/${failing.number}/opened`);

      expect(res.status).toBe(204);
    } finally {
      await db.execute(sql`DROP TRIGGER recent_tasks_test_failure ON recent_tasks`);
      await db.execute(sql`DROP FUNCTION recent_tasks_test_failure()`);
    }
    expect(await recentNumbers('ana')).toEqual([kept.number]);
  });
});

describe('each person’s own list', () => {
  test('two people never see each other’s, an administrator included', async () => {
    const anas = await newTask('Só da Ana');
    const brunos = await newTask('Só do Bruno');
    await open('ana', anas.number);
    await open('bruno', brunos.number);

    expect(await recentNumbers('ana')).toEqual([anas.number]);
    expect(await recentNumbers('bruno')).toEqual([brunos.number]);
    expect(await recentNumbers('admin')).toEqual([]);
  });

  test('Limpar tudo empties only the person’s own list', async () => {
    const task = await newTask('Para limpar');
    await open('ana', task.number);
    await open('bruno', task.number);

    await clear('ana');

    expect(await recentNumbers('ana')).toEqual([]);
    expect(await recentNumbers('bruno')).toEqual([task.number]);
  });

  test('another company’s task is not recorded: 404, as for any task out of sight', async () => {
    const task = await newTask('Desta empresa');

    const res = await call('otherCompany', 'POST', `/tasks/${task.number}/opened`);

    expect(res.status).toBe(404);
    expect(await recentNumbers('otherCompany')).toEqual([]);
  });
});

describe('tasks the person can no longer see', () => {
  test('leave the list without their title, and come back with access', async () => {
    const privateBoard = await made('/boards', { name: 'Quadro da Ana' });
    await made(`/boards/${privateBoard.id}/members`, { userId: people.ana.id });
    const task = await newTask('Título que não pode vazar', privateBoard);
    await open('ana', task.number);
    expect(await recentNumbers('ana')).toEqual([task.number]);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/boards/${privateBoard.id}/members/${people.ana.id}`,
      headers: { cookie: cookies.admin },
    });
    expect(removed.statusCode).toBeLessThan(300);
    const hidden = await call('ana', 'GET', '/me/recent-tasks');

    expect(hidden.body.items).toEqual([]);
    expect(JSON.stringify(hidden.body)).not.toContain('Título que não pode vazar');

    await made(`/boards/${privateBoard.id}/members`, { userId: people.ana.id });
    expect(await recentNumbers('ana')).toEqual([task.number]);
  });

  test('a deleted task is gone from everyone’s list', async () => {
    const task = await newTask('Vai ser apagada');
    await open('ana', task.number);
    await open('bruno', task.number);

    const deleted = await call('admin', 'DELETE', `/tasks/${task.number}`);

    expect(deleted.status).toBe(204);
    expect(await recentNumbers('ana')).toEqual([]);
    expect(await recentNumbers('bruno')).toEqual([]);
  });
});
