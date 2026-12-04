// GET /task-links: the description editor's # picker, and which linked tasks a reader may see.
// A task the reader cannot see must never come back, not even its title.
import { tasks, type Db } from '@rr/db';
import { eq } from 'drizzle-orm';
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
const cookies = {} as Record<'admin' | 'member' | 'otherAdmin', string>;
type Who = keyof typeof cookies;

/** Tasks by title: on the shared board unless the name says "secret" (a board the member is not on). */
const numbers = {} as Record<string, number>;
let sharedBoardId: string;
let projectId: string;

async function call(who: Who, path: string): Promise<{ status: number; body: any }> {
  const res = await app.inject({
    method: 'GET',
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
  });
  return { status: res.statusCode, body: res.json() };
}

async function post(who: Who, path: string, payload: object): Promise<any> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    payload,
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json();
}

/** A task made by the admin, in the test project (every task belongs to a project). */
async function newTask(payload: object): Promise<any> {
  return post('admin', '/tasks', { projectId, ...payload });
}

const titlesOf = (body: any) => body.items.map((item: any) => item.title);

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin, member } = await seedCompany(db);
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  cookies.admin = await loginAs(app, admin);
  cookies.member = await loginAs(app, member);
  cookies.otherAdmin = await loginAs(app, otherAdmin);
  projectId = await createTestProject(db, admin);

  const shared = await post('admin', '/boards', { name: 'Produto' });
  await post('admin', `/boards/${shared.id}/members`, { userId: member.id });
  const secret = await post('admin', '/boards', { name: 'Diretoria' });
  for (const title of ['Transferência de Cadastros - API', 'Transferência de Cadastros - Param']) {
    numbers[title] = (await newTask({ boardId: shared.id, title })).number;
  }
  numbers.secret = (await newTask({ boardId: secret.id, title: 'Transferência secreta' })).number;

  // For the filters: a second board the member is on, a closed task, and one assigned to them.
  sharedBoardId = shared.id;
  const sprint = await post('admin', '/boards', { name: 'Sprint 2' });
  await post('admin', `/boards/${sprint.id}/members`, { userId: member.id });
  numbers.otherBoard = (
    await newTask({ boardId: sprint.id, title: 'Filtro em outro quadro' })
  ).number;
  numbers.closed = (await newTask({ boardId: shared.id, title: 'Filtro já entregue' })).number;
  await db.update(tasks).set({ isClosed: true }).where(eq(tasks.number, numbers.closed!));
  numbers.mine = (
    await newTask({
      boardId: shared.id,
      title: 'Filtro com o membro',
      assigneeIds: [member.id],
    })
  ).number;
});

afterAll(async () => {
  await t.close();
});

describe('GET /task-links?search=', () => {
  test('finds tasks by words of their title, among the tasks the reader sees', async () => {
    const res = await call('member', '/task-links?search=transfer%C3%AAncia');
    expect(res.status).toBe(200);
    expect(titlesOf(res.body).sort()).toEqual([
      'Transferência de Cadastros - API',
      'Transferência de Cadastros - Param',
    ]);
  });

  test('finds a task by its number, with or without #', async () => {
    const number = numbers['Transferência de Cadastros - API']!;
    for (const search of [String(number), `%23${number}`]) {
      const res = await call('member', `/task-links?search=${search}`);
      expect(res.body.items[0]).toEqual({
        number,
        title: 'Transferência de Cadastros - API',
        isClosed: false,
      });
    }
  });

  test('never lists a task on a board the reader cannot see', async () => {
    const byWords = await call('member', '/task-links?search=secreta');
    expect(byWords.body.items).toEqual([]);
    const byNumber = await call('member', `/task-links?search=${numbers.secret}`);
    expect(titlesOf(byNumber.body)).not.toContain('Transferência secreta');
  });

  test('an admin sees the task on the board the member is not on', async () => {
    const res = await call('admin', '/task-links?search=secreta');
    expect(titlesOf(res.body)).toEqual(['Transferência secreta']);
  });

  test("another company's tasks never show", async () => {
    const res = await call('otherAdmin', '/task-links?search=transfer');
    expect(res.body.items).toEqual([]);
  });
});

describe('GET /task-links?search= with the filters of the picker', () => {
  test('boardId lists only the tasks on that board', async () => {
    const res = await call('member', `/task-links?search=filtro&boardId=${sharedBoardId}`);
    expect(res.status).toBe(200);
    expect(titlesOf(res.body).sort()).toEqual(['Filtro com o membro', 'Filtro já entregue']);
  });

  test('isOpen=true leaves out closed tasks', async () => {
    const res = await call('member', '/task-links?search=filtro&isOpen=true');
    expect(titlesOf(res.body).sort()).toEqual(['Filtro com o membro', 'Filtro em outro quadro']);
  });

  test('isMine=true lists only the tasks the reader is assigned to', async () => {
    const res = await call('member', '/task-links?search=filtro&isMine=true');
    expect(titlesOf(res.body)).toEqual(['Filtro com o membro']);
  });

  test('a search by number finds the task on any board, whatever the filters', async () => {
    const res = await call(
      'member',
      `/task-links?search=${numbers.otherBoard}&boardId=${sharedBoardId}&isOpen=true&isMine=true`,
    );
    expect(res.body.items[0]).toMatchObject({ number: numbers.otherBoard });
  });

  test('a board the reader cannot see still shows nothing hidden', async () => {
    const secretTask = await call('admin', `/task-links?search=${numbers.secret}`);
    expect(secretTask.body.items).toHaveLength(1);
    const res = await call('member', '/task-links?search=secreta&isOpen=true');
    expect(res.body.items).toEqual([]);
  });

  test('filters without a search are refused (400)', async () => {
    const res = await call('member', `/task-links?numbers=1&boardId=${sharedBoardId}`);
    expect(res.status).toBe(400);
  });
});

describe('GET /task-links?numbers=', () => {
  test('answers only the linked tasks the reader sees: hidden and missing ones are left out', async () => {
    const visible = numbers['Transferência de Cadastros - Param']!;
    const res = await call('member', `/task-links?numbers=${visible},${numbers.secret},999999`);
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      { number: visible, title: 'Transferência de Cadastros - Param', isClosed: false },
    ]);
  });

  test('search and numbers together are refused (400)', async () => {
    const res = await call('member', '/task-links?search=a&numbers=1');
    expect(res.status).toBe(400);
  });
});
