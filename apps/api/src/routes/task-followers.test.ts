// Seguidores: any active person of the company may follow a task, one add or remove per request
// (`task.follower_added` / `task.follower_removed`). A follower reads the task (and comments on
// it) even on a board they cannot see; the board, its lists and its other tasks stay hidden.
import { events, type Db } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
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
const people = {} as Record<'follower' | 'bystander' | 'former', TestUser>;
let otherCompanyAdmin: TestUser;
const cookies = {} as Record<'admin' | 'follower' | 'bystander', string>;
type Who = keyof typeof cookies;

type Reply = { status: number; body: any };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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

async function eventsOfType(taskId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, taskId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

/** A board only Ana (the admin) sees, with a task to follow and one nobody follows. */
let hiddenBoard: any;
let projectId: string;
let followed: any;
let notFollowed: any;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  people.follower = await createTestUser(db, admin, { role: 'member', name: 'Fábio Seguidor' });
  people.bystander = await createTestUser(db, admin, { role: 'member', name: 'Bia Ninguém' });
  people.former = await createTestUser(db, admin, {
    role: 'member',
    name: 'Ex Pessoa',
    isActive: false,
  });
  ({ admin: otherCompanyAdmin } = await seedCompany(db, { name: 'Outra Empresa' }));
  cookies.admin = await loginAs(app, admin);
  cookies.follower = await loginAs(app, people.follower);
  cookies.bystander = await loginAs(app, people.bystander);

  hiddenBoard = await made('/boards', { name: 'Sprint privado' });
  projectId = await createTestProject(db, admin);
  followed = await made('/tasks', {
    boardId: hiddenBoard.id,
    projectId,
    title: 'Tarefa seguida zq7',
  });
  notFollowed = await made('/tasks', {
    boardId: hiddenBoard.id,
    projectId,
    title: 'Outra secreta zq7',
  });
  await made(`/tasks/${followed.number}/followers`, { userId: people.follower.id });
});

afterAll(async () => {
  await t.close();
});

describe('following a task', () => {
  test('adding a follower answers who, records task.follower_added, and lists them', async () => {
    const task = await made('/tasks', { boardId: hiddenBoard.id, projectId, title: 'Para seguir' });

    const added = await call('admin', 'POST', `/tasks/${task.number}/followers`, {
      userId: people.bystander.id,
    });
    const listed = await call('admin', 'GET', `/tasks/${task.number}/followers`);

    expect(added.status).toBe(201);
    expect(added.body).toEqual({
      userId: people.bystander.id,
      name: 'Bia Ninguém',
      followedAt: expect.any(String),
      canEdit: false,
    });
    expect(listed.body.items).toEqual([added.body]);
    const [event] = await eventsOfType(task.id, 'task.follower_added');
    expect(event!.payload).toEqual({ after: { userId: people.bystander.id } });
  });

  test('the same person twice is a conflict; nobody inactive or of another company', async () => {
    const twice = await call('admin', 'POST', `/tasks/${followed.number}/followers`, {
      userId: people.follower.id,
    });
    const inactive = await call('admin', 'POST', `/tasks/${followed.number}/followers`, {
      userId: people.former.id,
    });
    const foreign = await call('admin', 'POST', `/tasks/${followed.number}/followers`, {
      userId: otherCompanyAdmin.id,
    });

    expect(twice.status).toBe(409);
    expect([inactive.status, inactive.body.error.code]).toEqual([422, 'invalid_follower']);
    expect([foreign.status, foreign.body.error.code]).toEqual([422, 'invalid_follower']);
  });

  test('someone who sees neither the task nor its board gets 404 for its followers', async () => {
    const list = await call('bystander', 'GET', `/tasks/${notFollowed.number}/followers`);
    const add = await call('bystander', 'POST', `/tasks/${notFollowed.number}/followers`, {
      userId: people.bystander.id,
    });

    expect(list.status).toBe(404);
    expect(add.status).toBe(404);
  });

  test('removing a follower records task.follower_removed; someone not following is 404', async () => {
    const task = await made('/tasks', { boardId: hiddenBoard.id, projectId, title: 'Para deixar' });
    await made(`/tasks/${task.number}/followers`, { userId: people.bystander.id });

    const removed = await call(
      'admin',
      'DELETE',
      `/tasks/${task.number}/followers/${people.bystander.id}`,
    );
    const again = await call(
      'admin',
      'DELETE',
      `/tasks/${task.number}/followers/${people.bystander.id}`,
    );

    expect(removed.status).toBe(204);
    expect(again.status).toBe(404);
    const [event] = await eventsOfType(task.id, 'task.follower_removed');
    expect(event!.payload).toEqual({ before: { userId: people.bystander.id } });
  });
});

describe('a follower of a task on a board they cannot see', () => {
  test('reads the task, named on its board, but cannot open the board', async () => {
    const asFollower = await call('follower', 'GET', `/tasks/${followed.number}`);
    const asAdmin = await call('admin', 'GET', `/tasks/${followed.number}`);

    expect(asFollower.status).toBe(200);
    expect(asFollower.body).toMatchObject({ boardName: 'Sprint privado', canOpenBoard: false });
    expect(asAdmin.body).toMatchObject({ boardName: 'Sprint privado', canOpenBoard: true });
    expect((await call('follower', 'GET', `/boards/${hiddenBoard.id}`)).status).toBe(404);
    expect((await call('follower', 'GET', `/tasks?boardId=${hiddenBoard.id}`)).status).toBe(404);
    expect((await call('follower', 'GET', `/tasks/${notFollowed.number}`)).status).toBe(404);
  });

  test('finds the task, and only it, in task lists, search and the # picker', async () => {
    const all = await call('follower', 'GET', '/tasks?limit=100');
    const following = await call('follower', 'GET', `/tasks?followedBy=${people.follower.id}`);
    const searched = await call('follower', 'GET', '/search?q=zq7');
    const picker = await call('follower', 'GET', '/task-links?search=zq7');

    const numbers = (items: any[]) => items.map((item) => item.number);
    expect(numbers(all.body.items)).toEqual([followed.number]);
    expect(numbers(following.body.items)).toEqual([followed.number]);
    expect(numbers(searched.body.tasks)).toEqual([followed.number]);
    expect(numbers(picker.body.items)).toEqual([followed.number]);
  });

  test('gets its card without a way into the board, as the task says', async () => {
    const cards = await call('follower', 'GET', '/tasks/cards?limit=100');
    const asAdmin = await call('admin', 'GET', `/tasks/cards?boardId=${hiddenBoard.id}`);

    expect(cards.status).toBe(200);
    expect(cards.body.items).toEqual([
      expect.objectContaining({ number: followed.number, canOpenBoard: false }),
    ]);
    const adminCard = asAdmin.body.items.find((item: any) => item.number === followed.number);
    expect(adminCard).toMatchObject({ canOpenBoard: true });
  });

  test('may comment, and change nothing else on the task', async () => {
    const path = `/tasks/${followed.number}`;

    const comment = await call('follower', 'POST', `${path}/comments`, { body: 'Acompanhando' });
    const edit = await call('follower', 'PATCH', path, { title: 'Mudei' });
    const addSomeone = await call('follower', 'POST', `${path}/followers`, {
      userId: people.bystander.id,
    });

    expect(comment.status).toBe(201);
    expect([edit.status, edit.body.error.details]).toEqual([403, { reason: 'follower_only' }]);
    expect([addSomeone.status, addSomeone.body.error.details]).toEqual([
      403,
      { reason: 'follower_only' },
    ]);
  });

  test('may stop following, and then the task is hidden again', async () => {
    const task = await made('/tasks', { boardId: hiddenBoard.id, projectId, title: 'Até logo' });
    await made(`/tasks/${task.number}/followers`, { userId: people.follower.id });
    expect((await call('follower', 'GET', `/tasks/${task.number}`)).status).toBe(200);

    const left = await call(
      'follower',
      'DELETE',
      `/tasks/${task.number}/followers/${people.follower.id}`,
    );

    expect(left.status).toBe(204);
    expect((await call('follower', 'GET', `/tasks/${task.number}`)).status).toBe(404);
  });
});

describe('GET /people/followable', () => {
  test('every active person of the company, by name', async () => {
    const res = await call('follower', 'GET', '/people/followable');

    expect(res.status).toBe(200);
    const names = res.body.items.map((person: any) => person.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'pt-BR')));
    expect(res.body.items).toEqual(
      expect.arrayContaining([
        { id: people.follower.id, name: 'Fábio Seguidor' },
        { id: people.bystander.id, name: 'Bia Ninguém' },
        { id: admin.id, name: admin.name },
      ]),
    );
    expect(names).not.toContain('Ex Pessoa');
    expect(res.body.items.map((person: any) => person.id)).not.toContain(otherCompanyAdmin.id);
  });
});
