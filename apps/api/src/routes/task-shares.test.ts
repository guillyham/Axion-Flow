// Compartilhar: someone who sees a task sends it, with an optional note, to other people of the
// company (`POST /tasks/:number/shares`). It lands in each receiver's own tabs and is listed in
// their `/auth/me` `sharedTabs` until they open it (`POST /tasks/:number/shares/opened`). Someone
// who cannot see the task becomes its follower, only when the sender agreed (`addAsFollowers`).
import { events, users, type Db } from '@rr/db';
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
type Who = 'admin' | 'marcio' | 'otto' | 'guest' | 'fabio' | 'rita' | 'olga';
const people = {} as Record<Who | 'former' | 'bot' | 'stranger', TestUser>;
const cookies = {} as Record<Who, string>;

type Reply = { status: number; body: any };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PATCH',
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

async function eventsOfType(entityId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, entityId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function me(who: Who) {
  return (await call(who, 'GET', '/auth/me')).body;
}

/** The tabs as stored, before `/auth/me` drops the ones the person cannot see. */
async function storedTabs(person: TestUser): Promise<number[]> {
  const [row] = await db
    .select({ preferences: users.preferences })
    .from(users)
    .where(eq(users.id, person.id));
  return (row!.preferences as { taskTabs?: number[] }).taskTabs ?? [];
}

let board: any;
let projectId: string;

async function newTask(title: string): Promise<any> {
  return made('/tasks', { boardId: board.id, projectId, title });
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  people.admin = admin;
  people.marcio = await createTestUser(db, admin, { name: 'Márcio Quadro' });
  people.otto = await createTestUser(db, admin, { name: 'Otto Fora' });
  people.olga = await createTestUser(db, admin, { name: 'Olga Fora' });
  people.guest = await createTestUser(db, admin, { role: 'guest', name: 'Gil Convidado' });
  people.fabio = await createTestUser(db, admin, { name: 'Fábio Seguidor' });
  people.rita = await createTestUser(db, admin, { name: 'Rita Abas' });
  people.former = await createTestUser(db, admin, { name: 'Ex Pessoa', isActive: false });
  people.bot = await createTestUser(db, admin, { name: 'Robô' });
  await db.update(users).set({ isBot: true }).where(eq(users.id, people.bot.id));
  ({ admin: people.stranger } = await seedCompany(db, { name: 'Outra Empresa' }));
  for (const who of ['admin', 'marcio', 'otto', 'guest', 'fabio', 'rita', 'olga'] as const) {
    cookies[who] = await loginAs(app, people[who]);
  }

  board = await made('/boards', { name: 'Sprint compartilhado' });
  projectId = await createTestProject(db, admin);
  for (const member of [people.marcio, people.guest, people.rita]) {
    await made(`/boards/${board.id}/members`, { userId: member.id });
  }
});

afterAll(async () => {
  await t.close();
});

describe('sharing a task', () => {
  test('puts the task in the receiver’s tabs, lists it in sharedTabs and records task.shared', async () => {
    const task = await newTask('Revisar contrato zs1');

    const shared = await call('admin', 'POST', `/tasks/${task.number}/shares`, {
      userIds: [people.marcio.id],
      note: '  Dá uma olhada  ',
    });

    expect(shared.status, JSON.stringify(shared.body)).toBe(200);
    expect(shared.body).toEqual({
      sharedWith: [{ id: people.marcio.id, name: 'Márcio Quadro', addedAsFollower: false }],
    });
    const marcio = await me('marcio');
    expect(marcio.preferences.taskTabs).toContain(task.number);
    expect(marcio.sharedTabs).toEqual([
      {
        taskNumber: task.number,
        sharedBy: { id: admin.id, name: admin.name },
        note: 'Dá uma olhada',
        sharedAt: expect.any(String),
      },
    ]);
    const [event] = await eventsOfType(task.id, 'task.shared');
    expect(event!.payload).toEqual({
      after: {
        shares: [{ shareId: expect.any(String), userId: people.marcio.id }],
        note: 'Dá uma olhada',
      },
    });
    const preferenceEvents = await eventsOfType(people.marcio.id, 'user.preferences_updated');
    expect(preferenceEvents.at(-1)!.payload).toMatchObject({
      after: { taskTabs: expect.arrayContaining([task.number]) },
    });
  });

  test('a task the sender cannot see is a 404', async () => {
    const task = await newTask('Secreta zs2');
    const res = await call('otto', 'POST', `/tasks/${task.number}/shares`, {
      userIds: [people.marcio.id],
    });
    expect(res.status).toBe(404);
  });

  test('a guest may not share', async () => {
    const task = await newTask('Do convidado zs3');
    const res = await call('guest', 'POST', `/tasks/${task.number}/shares`, {
      userIds: [people.marcio.id],
    });
    expect(res.status).toBe(403);
  });

  test.each([
    ['the sender', 'admin'],
    ['an inactive person', 'former'],
    ['a bot', 'bot'],
    ['someone of another company', 'stranger'],
  ] as const)('%s cannot receive a share (422)', async (_label, receiver) => {
    const task = await newTask(`Recusada ${receiver} zs4`);
    const res = await call('admin', 'POST', `/tasks/${task.number}/shares`, {
      userIds: [people[receiver].id],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('invalid_share_person');
  });

  test('someone who cannot see the task needs the sender’s yes: 409 needs_followers, nothing written', async () => {
    const task = await newTask('Precisa seguir zs5');

    const res = await call('admin', 'POST', `/tasks/${task.number}/shares`, {
      userIds: [people.marcio.id, people.otto.id],
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('needs_followers');
    expect(res.body.error.details).toEqual({ userIds: [people.otto.id] });
    expect(await eventsOfType(task.id, 'task.shared')).toEqual([]);
    expect(await storedTabs(people.marcio)).not.toContain(task.number);
  });

  test('with addAsFollowers they follow the task: they see it, not its board', async () => {
    const task = await newTask('Agora segue zs6');

    const res = await call('admin', 'POST', `/tasks/${task.number}/shares`, {
      userIds: [people.otto.id],
      addAsFollowers: true,
    });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.sharedWith).toEqual([
      { id: people.otto.id, name: 'Otto Fora', addedAsFollower: true },
    ]);
    expect((await call('otto', 'GET', `/tasks/${task.number}`)).status).toBe(200);
    expect((await call('otto', 'GET', `/boards/${board.id}`)).status).toBe(404);
    const [followed] = await eventsOfType(task.id, 'task.follower_added');
    expect(followed!.payload).toEqual({ after: { userId: people.otto.id }, viaShare: true });
    expect((await me('otto')).preferences.taskTabs).toContain(task.number);
  });

  test('someone who sees the task only as a follower may not make others follow it (403)', async () => {
    const task = await newTask('Do seguidor zs7');
    await made(`/tasks/${task.number}/followers`, { userId: people.fabio.id });

    const outsider = await call('fabio', 'POST', `/tasks/${task.number}/shares`, {
      userIds: [people.olga.id],
      addAsFollowers: true,
    });
    const boardPerson = await call('fabio', 'POST', `/tasks/${task.number}/shares`, {
      userIds: [people.marcio.id],
    });

    expect(outsider.status).toBe(403);
    expect(boardPerson.status).toBe(200);
  });
});

describe('the receiver’s tabs', () => {
  // Final review (2026-12-09): the server no longer puts the tab back on every save, which lost
  // tabs at the cap and made a tab unclosable in a window that missed the share. The share stays
  // in /auth/me until opened, and the web app puts its tab back (task/useSharedTabs.ts).
  test('a save from a window that has not heard of the share is taken as sent; /auth/me still lists it', async () => {
    const task = await newTask('Aba protegida zs8');
    await made(`/tasks/${task.number}/shares`, { userIds: [people.marcio.id] });

    await call('marcio', 'PATCH', '/me/preferences', { taskTabs: [] });

    expect(await storedTabs(people.marcio)).not.toContain(task.number);
    const listed = (await me('marcio')).sharedTabs.map((tab: any) => tab.taskNumber);
    expect(listed).toContain(task.number);
  });

  test('at 30 tabs, a save keeps the tab the person just opened', async () => {
    const task = await newTask('No limite zs8b');
    await made(`/tasks/${task.number}/shares`, { userIds: [people.rita.id] });
    const others = Array.from({ length: 29 }, (_, i) => 910_001 + i);

    await call('rita', 'PATCH', '/me/preferences', { taskTabs: [...others, 910_100] });

    const tabs = await storedTabs(people.rita);
    expect(tabs).toHaveLength(30);
    expect(tabs.at(-1)).toBe(910_100);
  });

  test('a share of a task the person no longer sees is not listed', async () => {
    const task = await newTask('Deixou de ver zs8c');
    await made(`/tasks/${task.number}/shares`, {
      userIds: [people.olga.id],
      addAsFollowers: true,
    });
    expect((await me('olga')).sharedTabs.map((tab: any) => tab.taskNumber)).toContain(task.number);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/tasks/${task.number}/followers/${people.olga.id}`,
      headers: { cookie: cookies.admin },
    });
    expect(removed.statusCode).toBeLessThan(300);

    const listed = (await me('olga')).sharedTabs.map((tab: any) => tab.taskNumber);
    expect(listed).not.toContain(task.number);
  });

  test('opening the shared tab ends the glow once; then closing it removes the tab', async () => {
    const task = await newTask('Aberta zs9');
    await made(`/tasks/${task.number}/shares`, { userIds: [people.marcio.id] });

    const opened = await call('marcio', 'POST', `/tasks/${task.number}/shares/opened`);
    const again = await call('marcio', 'POST', `/tasks/${task.number}/shares/opened`);
    await call('marcio', 'PATCH', '/me/preferences', {
      taskTabs: (await storedTabs(people.marcio)).filter((n) => n !== task.number),
    });

    expect(opened.status).toBe(204);
    expect(again.status).toBe(204);
    expect((await eventsOfType(task.id, 'task.share_opened')).length).toBe(1);
    const marcio = await me('marcio');
    expect(marcio.sharedTabs.map((tab: any) => tab.taskNumber)).not.toContain(task.number);
    expect(marcio.preferences.taskTabs).not.toContain(task.number);
  });

  test('marking opened a task the person cannot see is a 404', async () => {
    const task = await newTask('Nunca vista zs10');
    expect((await call('otto', 'POST', `/tasks/${task.number}/shares/opened`)).status).toBe(404);
  });

  test('a share to someone with 30 tabs drops the leftmost tab that is not an unopened share', async () => {
    const first = await newTask('Primeira compartilhada zs11');
    const second = await newTask('Segunda compartilhada zs11');
    await made(`/tasks/${first.number}/shares`, { userIds: [people.rita.id] });
    const others = Array.from({ length: 29 }, (_, i) => 900_001 + i);
    await call('rita', 'PATCH', '/me/preferences', { taskTabs: [first.number, ...others] });

    await made(`/tasks/${second.number}/shares`, { userIds: [people.rita.id] });

    const tabs = await storedTabs(people.rita);
    expect(tabs).toHaveLength(30);
    expect(tabs[0]).toBe(first.number);
    expect(tabs).not.toContain(900_001);
    expect(tabs.at(-1)).toBe(second.number);
  });

  test('two shares of one task before it is opened: one sharedTabs entry, the newest note', async () => {
    const task = await newTask('Duas vezes zs12');
    await made(`/tasks/${task.number}/shares`, { userIds: [people.marcio.id], note: 'primeira' });
    await made(`/tasks/${task.number}/shares`, { userIds: [people.marcio.id], note: 'segunda' });

    const entries = (await me('marcio')).sharedTabs.filter(
      (tab: any) => tab.taskNumber === task.number,
    );

    expect(entries).toEqual([expect.objectContaining({ note: 'segunda' })]);
    expect((await storedTabs(people.marcio)).filter((n) => n === task.number)).toHaveLength(1);
  });
});

describe('who a task may be shared with', () => {
  test('every active person but the asker, saying who sees the task now', async () => {
    const task = await newTask('Lista zs13');

    const res = await call('admin', 'GET', `/tasks/${task.number}/share-people`);

    expect(res.status).toBe(200);
    const byId = new Map(res.body.items.map((person: any) => [person.id, person]));
    expect(byId.get(people.marcio.id)).toEqual({
      id: people.marcio.id,
      name: 'Márcio Quadro',
      seesTask: true,
    });
    expect(byId.get(people.otto.id)).toMatchObject({ seesTask: false });
    expect(byId.has(admin.id)).toBe(false);
    expect(byId.has(people.former.id)).toBe(false);
    expect(byId.has(people.bot.id)).toBe(false);
    expect(byId.has(people.stranger.id)).toBe(false);
  });

  test('a guest, or someone who cannot see the task, gets a 404', async () => {
    const task = await newTask('Lista fechada zs14');
    expect((await call('guest', 'GET', `/tasks/${task.number}/share-people`)).status).toBe(404);
    expect((await call('otto', 'GET', `/tasks/${task.number}/share-people`)).status).toBe(404);
  });
});

describe('Registro', () => {
  test('the share shows in the task’s log with who got it, never the note meant for them', async () => {
    const task = await newTask('No registro zs15');
    await made(`/tasks/${task.number}/shares`, { userIds: [people.marcio.id], note: 'só para ti' });
    await call('marcio', 'POST', `/tasks/${task.number}/shares/opened`);

    const log = await call('admin', 'GET', `/tasks/${task.number}/log`);

    const types = log.body.items.map((item: any) => item.type);
    const entry = log.body.items.find((item: any) => item.type === 'task.shared');
    expect(entry).toMatchObject({ actor: { id: admin.id }, data: { userIds: [people.marcio.id] } });
    expect(JSON.stringify(entry)).not.toContain('só para ti');
    expect(types).not.toContain('task.share_opened');
  });
});
