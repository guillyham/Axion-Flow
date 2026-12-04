// Seguidores › "pode editar": the task's owner (its creator, its board's admins, company admins)
// lets a follower edit the task without opening its board (`PATCH /tasks/:number/followers/:userId`,
// `task.follower_edit_granted` / `task.follower_edit_revoked`). The task response says whether the
// viewer may edit (`canEdit`), and the followers list says who may and whether the viewer may grant.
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
const people = {} as Record<
  'creator' | 'boardAdmin' | 'onBoard' | 'follower' | 'granted' | 'outsider',
  TestUser
>;
const cookies = {} as Record<'admin' | keyof typeof people, string>;
type Who = keyof typeof cookies;
type Reply = { status: number; body: any };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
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

/** A board where Carla (creator) and Otto (onBoard) are members and Bruno is its admin. */
let board: any;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;
/** Carla's task, followed by Fábio (no grant) and Gil (granted in beforeAll). */
let task: any;

const grantPath = (userId: string, number = task.number) => `/tasks/${number}/followers/${userId}`;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  people.creator = await createTestUser(db, admin, { role: 'member', name: 'Carla Criadora' });
  people.boardAdmin = await createTestUser(db, admin, { role: 'manager', name: 'Bruno Admin' });
  people.onBoard = await createTestUser(db, admin, { role: 'member', name: 'Otto No Quadro' });
  people.follower = await createTestUser(db, admin, { role: 'member', name: 'Fábio Seguidor' });
  people.granted = await createTestUser(db, admin, { role: 'member', name: 'Gil Editor' });
  people.outsider = await createTestUser(db, admin, { role: 'member', name: 'Olga De Fora' });
  cookies.admin = await loginAs(app, admin);
  for (const who of Object.keys(people) as (keyof typeof people)[]) {
    cookies[who] = await loginAs(app, people[who]);
  }

  const created = await made('/boards', { name: 'Sprint fechado' });
  board = (await call('admin', 'GET', `/boards/${created.id}`)).body;
  await made(`/boards/${board.id}/members`, { userId: people.creator.id });
  await made(`/boards/${board.id}/members`, { userId: people.onBoard.id });
  await made(`/boards/${board.id}/members`, { userId: people.boardAdmin.id, isAdmin: true });
  task = await made(
    '/tasks',
    { boardId: board.id, projectId, title: 'Tarefa da Carla' },
    'creator',
  );
  await made(`/tasks/${task.number}/followers`, { userId: people.follower.id });
  await made(`/tasks/${task.number}/followers`, { userId: people.granted.id });
  const granted = await call('admin', 'PATCH', grantPath(people.granted.id), { canEdit: true });
  expect(granted.status, JSON.stringify(granted.body)).toBe(200);
});

afterAll(async () => {
  await t.close();
});

describe('canEdit on the task', () => {
  test.each([
    ['admin', true, true],
    ['creator', true, true],
    ['onBoard', true, true],
    ['follower', false, false],
    ['granted', true, false],
  ] as const)('%s: canEdit %s, canOpenBoard %s', async (who, canEdit, canOpenBoard) => {
    const res = await call(who, 'GET', `/tasks/${task.number}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ canEdit, canOpenBoard });
  });

  test('task lists carry it too', async () => {
    const listed = await call('granted', 'GET', '/tasks?limit=100');
    expect(listed.body.items).toEqual([
      expect.objectContaining({ number: task.number, canEdit: true }),
    ]);
  });

  test('the task says which stage it is in, by name, for those who cannot open the board', async () => {
    const res = await call('follower', 'GET', `/tasks/${task.number}`);
    expect(res.body.stageName).toBe('Backlog');
  });
});

describe('the followers list', () => {
  test('says who may edit, and whether the viewer may change that', async () => {
    const asCreator = await call('creator', 'GET', `/tasks/${task.number}/followers`);
    const asFollower = await call('follower', 'GET', `/tasks/${task.number}/followers`);

    expect(asCreator.body).toEqual({
      canGrantEdit: true,
      items: [
        expect.objectContaining({ userId: people.follower.id, canEdit: false }),
        expect.objectContaining({ userId: people.granted.id, canEdit: true }),
      ],
    });
    expect(asFollower.body.canGrantEdit).toBe(false);
  });
});

describe('giving and taking "pode editar"', () => {
  test('granting answers the follower and records task.follower_edit_granted', async () => {
    const someone = await createTestUser(db, admin, { role: 'member', name: 'Nina Nova' });
    const fresh = await made(
      '/tasks',
      { boardId: board.id, projectId, title: 'Outra da Carla' },
      'creator',
    );
    await made(`/tasks/${fresh.number}/followers`, { userId: someone.id });

    const res = await call('creator', 'PATCH', grantPath(someone.id, fresh.number), {
      canEdit: true,
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      userId: someone.id,
      name: 'Nina Nova',
      followedAt: expect.any(String),
      canEdit: true,
    });
    const [event] = await eventsOfType(fresh.id, 'task.follower_edit_granted');
    expect(event!.payload).toEqual({ after: { userId: someone.id } });
    expect(event!.actorId).toBe(people.creator.id);
  });

  test('revoking records task.follower_edit_revoked; the same value again records nothing', async () => {
    const someone = await createTestUser(db, admin, { role: 'member', name: 'Rui Revogado' });
    const fresh = await made(
      '/tasks',
      { boardId: board.id, projectId, title: 'Mais uma' },
      'creator',
    );
    await made(`/tasks/${fresh.number}/followers`, { userId: someone.id });
    await call('boardAdmin', 'PATCH', grantPath(someone.id, fresh.number), { canEdit: true });

    const revoked = await call('boardAdmin', 'PATCH', grantPath(someone.id, fresh.number), {
      canEdit: false,
    });
    const again = await call('boardAdmin', 'PATCH', grantPath(someone.id, fresh.number), {
      canEdit: false,
    });

    expect(revoked.body.canEdit).toBe(false);
    expect(again.status).toBe(200);
    const revokedEvents = await eventsOfType(fresh.id, 'task.follower_edit_revoked');
    expect(revokedEvents.map((event) => event.payload)).toEqual([
      { before: { userId: someone.id } },
    ]);
  });

  test.each([
    ['admin', 200],
    ['creator', 200],
    ['boardAdmin', 200],
    ['onBoard', 403],
    ['follower', 403],
    ['granted', 403],
    ['outsider', 404],
  ] as const)('%s granting: %s', async (who, status) => {
    const res = await call(who, 'PATCH', grantPath(people.follower.id), { canEdit: false });
    expect(res.status, JSON.stringify(res.body)).toBe(status);
  });

  test('someone not following the task is 404, like a task the actor cannot see', async () => {
    const notFollowing = await call('creator', 'PATCH', grantPath(people.onBoard.id), {
      canEdit: true,
    });
    const unknownTask = await call('creator', 'PATCH', grantPath(people.follower.id, 999_999), {
      canEdit: true,
    });
    expect(notFollowing.status).toBe(404);
    expect(unknownTask.status).toBe(404);
  });

  test('the body must say canEdit, true or false', async () => {
    const res = await call('creator', 'PATCH', grantPath(people.follower.id), { canEdit: 'sim' });
    expect(res.status).toBe(400);
  });
});

describe('a follower given "pode editar"', () => {
  test('edits the task, its tags and files, and still cannot open the board', async () => {
    const edit = await call('granted', 'PATCH', `/tasks/${task.number}`, {
      title: 'Título do Gil',
      isUrgent: true,
    });
    const tags = await call('granted', 'PUT', `/tasks/${task.number}/tags`, { tagIds: [] });
    const openBoard = await call('granted', 'GET', `/boards/${board.id}`);

    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect(edit.body).toMatchObject({ title: 'Título do Gil', isUrgent: true });
    expect(tags.status, JSON.stringify(tags.body)).toBe(200);
    expect(openBoard.status).toBe(404);
  });

  test('what needs the board stays refused: move, delete, clone, time, adding followers', async () => {
    const tries = [
      call('granted', 'POST', `/tasks/${task.number}/move`, { stageId: board.stages.at(-1).id }),
      call('granted', 'DELETE', `/tasks/${task.number}`),
      call('granted', 'POST', `/tasks/${task.number}/clone`, {
        boardId: board.id,
        stageId: board.stages[0].id,
      }),
      call('granted', 'POST', `/tasks/${task.number}/timer/start`),
      call('granted', 'POST', `/tasks/${task.number}/followers`, { userId: people.onBoard.id }),
    ];
    for (const res of await Promise.all(tries)) {
      expect([res.status, res.body?.error?.details]).toEqual([403, { reason: 'follower_only' }]);
    }
  });

  test('once revoked, editing is refused again', async () => {
    const someone = await createTestUser(db, admin, { role: 'member', name: 'Vera Volta' });
    cookies.outsider = await loginAs(app, someone);
    await made(`/tasks/${task.number}/followers`, { userId: someone.id });
    await call('creator', 'PATCH', grantPath(someone.id), { canEdit: true });
    const allowed = await call('outsider', 'PATCH', `/tasks/${task.number}`, { isUrgent: false });

    await call('creator', 'PATCH', grantPath(someone.id), { canEdit: false });
    const refused = await call('outsider', 'PATCH', `/tasks/${task.number}`, { isUrgent: true });
    const shown = await call('outsider', 'GET', `/tasks/${task.number}`);

    expect(allowed.status).toBe(200);
    expect([refused.status, refused.body.error.details]).toEqual([
      403,
      { reason: 'follower_only' },
    ]);
    expect(shown.body.canEdit).toBe(false);
    cookies.outsider = await loginAs(app, people.outsider);
  });
});
