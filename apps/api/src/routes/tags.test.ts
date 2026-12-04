// Tags (spec §20): company-wide, managed by company admins in the Configurações panel, set by hand
// on tasks. An unwanted tag is archived, never deleted (spec §24): it leaves the pickers but
// stays on the tasks that carry it.
import { events, type Db } from '@rr/db';
import { type StoredEvent } from '@rr/shared';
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
let member: TestUser;
const cookies = {} as Record<'admin' | 'manager' | 'member' | 'guest' | 'otherAdmin', string>;
type Who = keyof typeof cookies;
let board: any;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;

type Reply = { status: number; body: any };

async function call(
  who: Who | null,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: who === null ? {} : { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function eventsOfType(entityId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, entityId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function newTag(name: string, color: string | null = null): Promise<any> {
  const res = await call('admin', 'POST', '/tags', { name, color });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

async function newTask(title: string): Promise<any> {
  const res = await call('member', 'POST', '/tasks', { boardId: board.id, projectId, title });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  const manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  const guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  for (const [who, user] of Object.entries({ admin, manager, member, guest, otherAdmin })) {
    cookies[who as Who] = await loginAs(app, user);
  }
  board = (await call('admin', 'POST', '/boards', { name: 'Produto' })).body;
  for (const user of [member, guest]) {
    await call('admin', 'POST', `/boards/${board.id}/members`, { userId: user.id });
  }
});

afterAll(async () => {
  await t.close();
});

describe('POST /tags', () => {
  test('a task editor creates a tag from its picker without the settings permission', async () => {
    const task = await newTask('Picker creates tag');
    const created = await call('member', 'POST', `/tasks/${task.number}/tags`, {
      name: 'Created in a task',
    });
    expect(created.status).toBe(201);
    expect(await eventsOfType(created.body.id, 'tag.created')).toHaveLength(1);
    expect(
      (await call('member', 'POST', '/tags', { name: 'Settings stays protected' })).status,
    ).toBe(403);
    expect(
      (await call('otherAdmin', 'POST', `/tasks/${task.number}/tags`, { name: 'Hidden' })).status,
    ).toBe(404);
  });
  test('an admin creates a tag; it is recorded in tag.created', async () => {
    const tag = await newTag('  Cliente VIP ', '#7C3AED');
    expect(tag).toMatchObject({ name: 'Cliente VIP', color: '#7C3AED', isArchived: false });

    const [created] = await eventsOfType(tag.id, 'tag.created');
    expect(created!.payload).toEqual({
      after: { name: 'Cliente VIP', color: '#7C3AED', isArchived: false },
    });
  });

  test.each(['manager', 'member', 'guest'] as const)(
    'a %s may not create one (403), and nothing is written',
    async (who) => {
      const res = await call(who, 'POST', '/tags', { name: `Proibida ${who}` });
      expect(res.status).toBe(403);
      const list = (await call('admin', 'GET', '/tags')).body.items;
      expect(list.map((tag: any) => tag.name)).not.toContain(`Proibida ${who}`);
    },
  );

  test('a name already taken, whatever its accents and capitals, is a 409', async () => {
    await newTag('Revisão');
    const res = await call('admin', 'POST', '/tags', { name: 'REVISAO' });
    expect(res.status).toBe(409);
  });

  test('an empty name or a colour that is not #RRGGBB is a 400', async () => {
    expect((await call('admin', 'POST', '/tags', { name: '  ' })).status).toBe(400);
    expect((await call('admin', 'POST', '/tags', { name: 'Cor', color: 'red' })).status).toBe(400);
  });
});

describe('GET /tags', () => {
  test('everyone in the company reads every tag, archived ones marked, by name', async () => {
    const zebra = await newTag('Zebra');
    await call('admin', 'PATCH', `/tags/${zebra.id}`, { isArchived: true });
    for (const who of ['member', 'guest'] as const) {
      const res = await call(who, 'GET', '/tags');
      expect(res.status).toBe(200);
      const names = res.body.items.map((tag: any) => tag.name);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'pt-BR')));
      expect(res.body.items.find((tag: any) => tag.id === zebra.id)).toMatchObject({
        isArchived: true,
      });
    }
  });

  test('another company sees none of them', async () => {
    const res = await call('otherAdmin', 'GET', '/tags');
    expect(res.body.items).toEqual([]);
  });
});

describe('PATCH /tags/:id', () => {
  test('an admin renames and recolours a tag; tag.updated holds only what changed', async () => {
    const tag = await newTag('Bug', '#DC2626');
    const res = await call('admin', 'PATCH', `/tags/${tag.id}`, { name: 'Defeito' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Defeito', color: '#DC2626' });

    const [updated] = await eventsOfType(tag.id, 'tag.updated');
    expect(updated!.payload).toEqual({ before: { name: 'Bug' }, after: { name: 'Defeito' } });
  });

  test('archiving and restoring are recorded; the same value again emits nothing', async () => {
    const tag = await newTag('Antiga');
    await call('admin', 'PATCH', `/tags/${tag.id}`, { isArchived: true });
    await call('admin', 'PATCH', `/tags/${tag.id}`, { isArchived: true });
    await call('admin', 'PATCH', `/tags/${tag.id}`, { isArchived: false });
    const updates = await eventsOfType(tag.id, 'tag.updated');
    expect(updates.map((event) => event.payload)).toEqual([
      { before: { isArchived: false }, after: { isArchived: true } },
      { before: { isArchived: true }, after: { isArchived: false } },
    ]);
  });

  test('a member gets 403; another company’s admin gets 404, as for a missing tag', async () => {
    const tag = await newTag('Privada');
    expect((await call('member', 'PATCH', `/tags/${tag.id}`, { name: 'X' })).status).toBe(403);
    expect((await call('otherAdmin', 'PATCH', `/tags/${tag.id}`, { name: 'X' })).status).toBe(404);
    expect(
      (await call('admin', 'PATCH', '/tags/01ARZ3NDEKTSV4RRFFQ69G5FAV', { name: 'X' })).status,
    ).toBe(404);
  });

  test('renaming onto a name another tag has is a 409', async () => {
    const tag = await newTag('Frontend');
    await newTag('Backend');
    expect((await call('admin', 'PATCH', `/tags/${tag.id}`, { name: 'backend' })).status).toBe(409);
  });
});

describe('PUT /tasks/:number/tags', () => {
  test('someone who can write the task sets its tags; the task answers them, by name', async () => {
    const urgente = await newTag('Urgente cliente', '#B91C1C');
    const design = await newTag('Design');
    const task = await newTask('Tela de login');

    const res = await call('member', 'PUT', `/tasks/${task.number}/tags`, {
      tagIds: [urgente.id, design.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const expected = [
      { id: design.id, name: 'Design', color: null, isArchived: false },
      { id: urgente.id, name: 'Urgente cliente', color: '#B91C1C', isArchived: false },
    ];
    expect(res.body.tags).toEqual(expected);
    expect((await call('member', 'GET', `/tasks/${task.number}`)).body.tags).toEqual(expected);

    const [set] = await eventsOfType(task.id, 'task.tags_set');
    expect(set!.payload).toEqual({ before: [], after: [urgente.id, design.id].sort() });
  });

  test('a new task has no tags; the board list carries them too', async () => {
    const task = await newTask('Sem tags');
    expect(task.tags).toEqual([]);
    const list = await call('member', 'GET', `/tasks?boardId=${board.id}&limit=100`);
    expect(list.body.items.every((item: any) => Array.isArray(item.tags))).toBe(true);
  });

  test('an archived tag stays on the task, but cannot be put on another one (422)', async () => {
    const legado = await newTag('Legado');
    const first = await newTask('Antes do arquivo');
    await call('member', 'PUT', `/tasks/${first.number}/tags`, { tagIds: [legado.id] });
    await call('admin', 'PATCH', `/tags/${legado.id}`, { isArchived: true });

    const kept = (await call('member', 'GET', `/tasks/${first.number}`)).body.tags;
    expect(kept).toEqual([{ id: legado.id, name: 'Legado', color: null, isArchived: true }]);
    // Saving the task's tags again with the archived one still on it is fine.
    const again = await call('member', 'PUT', `/tasks/${first.number}/tags`, {
      tagIds: [legado.id],
    });
    expect(again.status).toBe(200);

    const second = await newTask('Depois do arquivo');
    const res = await call('member', 'PUT', `/tasks/${second.number}/tags`, {
      tagIds: [legado.id],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('invalid_tag');
  });

  test('the same tags again emit nothing; an empty list takes them all off', async () => {
    const tag = await newTag('Repetida');
    const task = await newTask('Repetição');
    const path = `/tasks/${task.number}/tags`;
    await call('member', 'PUT', path, { tagIds: [tag.id] });
    await call('member', 'PUT', path, { tagIds: [tag.id] });
    await call('member', 'PUT', path, { tagIds: [] });
    const sets = await eventsOfType(task.id, 'task.tags_set');
    expect(sets.map((event) => event.payload)).toEqual([
      { before: [], after: [tag.id] },
      { before: [tag.id], after: [] },
    ]);
  });

  test('a guest gets 403; another company gets 404 for the task and for its tags', async () => {
    const tag = await newTag('Interna');
    const task = await newTask('Interna');
    const path = `/tasks/${task.number}/tags`;
    expect((await call('guest', 'PUT', path, { tagIds: [tag.id] })).status).toBe(403);
    expect((await call('otherAdmin', 'PUT', path, { tagIds: [] })).status).toBe(404);

    const foreignTag = (await call('otherAdmin', 'POST', '/tags', { name: 'Estrangeira' })).body;
    const res = await call('member', 'PUT', path, { tagIds: [foreignTag.id] });
    expect(res.status).toBe(404);
  });
});

describe('the API document', () => {
  test('lists the tag routes', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/tags'] ?? {}).sort()).toEqual(['get', 'post']);
    expect(Object.keys(doc.paths['/api/v1/tags/{id}'] ?? {})).toEqual(['patch']);
    expect(Object.keys(doc.paths['/api/v1/tasks/{number}/tags'] ?? {}).sort()).toEqual([
      'post',
      'put',
    ]);
  });

  test.each([
    ['GET', '/tags'],
    ['POST', '/tags'],
    ['PATCH', '/tags/01ARZ3NDEKTSV4RRFFQ69G5FAV'],
    ['PUT', '/tasks/1/tags'],
  ] as const)('%s %s without credentials → 401', async (method, path) => {
    const res = await call(null, method, path, method === 'GET' ? undefined : {});
    expect(res.status).toBe(401);
  });
});
