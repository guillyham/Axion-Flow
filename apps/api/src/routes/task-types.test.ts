// Task types managed in the Configurações panel: company admins create them, rename and recolour
// them, set their short name, and hide them. A type is never deleted (tasks keep it, spec §24);
// a hidden one is the same flag the Runrun.it import uses (`is_hidden`), left out of pickers.
import { events, taskTypes, type Db } from '@rr/db';
import { type StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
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

type Reply = { status: number; body: any };

async function call(
  who: Who | null,
  method: 'GET' | 'POST' | 'PATCH',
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

async function newType(body: object): Promise<any> {
  const res = await call('admin', 'POST', '/task-types', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  const manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  const guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  for (const [who, user] of Object.entries({ admin, manager, member, guest, otherAdmin })) {
    cookies[who as Who] = await loginAs(app, user);
  }
});

afterAll(async () => {
  await t.close();
});

describe('POST /task-types', () => {
  test('an admin creates a type; task_type.created holds every field', async () => {
    const type = await newType({ name: ' Design ', shortName: 'DSG', color: '#0EA5E9' });
    expect(type).toMatchObject({
      name: 'Design',
      shortName: 'DSG',
      color: '#0EA5E9',
      isChainable: false,
      isHidden: false,
    });

    const [created] = await eventsOfType(type.id, 'task_type.created');
    expect(created!.payload).toEqual({
      after: {
        name: 'Design',
        shortName: 'DSG',
        color: '#0EA5E9',
        isChainable: false,
        isHidden: false,
        standardEffortMinutes: 120,
        isDefault: false,
        workKind: null,
      },
    });
  });

  test('a type may start with its kind of work', async () => {
    const type = await newType({ name: 'Testes manuais', workKind: 'test' });
    expect(type).toMatchObject({ workKind: 'test' });
  });

  test('short name and colour may be left out', async () => {
    const type = await newType({ name: 'Suporte' });
    expect(type).toMatchObject({ shortName: null, color: null });
  });

  test.each(['manager', 'member', 'guest'] as const)('a %s may not (403)', async (who) => {
    expect((await call(who, 'POST', '/task-types', { name: 'Proibido' })).status).toBe(403);
  });

  test('an empty name or a bad colour is a 400', async () => {
    expect((await call('admin', 'POST', '/task-types', { name: '' })).status).toBe(400);
    const badColour = await call('admin', 'POST', '/task-types', { name: 'X', color: 'azul' });
    expect(badColour.status).toBe(400);
  });
});

describe('PATCH /task-types/:id', () => {
  test('an admin renames and recolours a type; task_type.updated holds only those', async () => {
    const type = await newType({ name: 'Reunião', color: '#111111' });
    const res = await call('admin', 'PATCH', `/task-types/${type.id}`, {
      name: 'Reunião de equipe',
      color: '#222222',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ name: 'Reunião de equipe', color: '#222222' });

    const [updated] = await eventsOfType(type.id, 'task_type.updated');
    expect(updated!.payload).toEqual({
      before: { name: 'Reunião', color: '#111111' },
      after: { name: 'Reunião de equipe', color: '#222222' },
    });
  });

  test('hiding a type marks it in the list everyone reads, and can be undone', async () => {
    const type = await newType({ name: 'Obsoleto' });
    await call('admin', 'PATCH', `/task-types/${type.id}`, { isHidden: true });

    const listed = (await call('member', 'GET', '/task-types')).body.items;
    expect(listed.find((item: any) => item.id === type.id)).toMatchObject({ isHidden: true });

    await call('admin', 'PATCH', `/task-types/${type.id}`, { isHidden: false });
    const updates = await eventsOfType(type.id, 'task_type.updated');
    expect(updates.map((event) => event.payload)).toEqual([
      { before: { isHidden: false }, after: { isHidden: true } },
      { before: { isHidden: true }, after: { isHidden: false } },
    ]);
  });

  test('a member gets 403; another company’s admin gets 404', async () => {
    const type = await newType({ name: 'Interno' });
    const path = `/task-types/${type.id}`;
    expect((await call('member', 'PATCH', path, { name: 'X' })).status).toBe(403);
    expect((await call('otherAdmin', 'PATCH', path, { name: 'X' })).status).toBe(404);
  });

  test('an admin sets the kind of work, lists show it, and an unknown kind is a 400', async () => {
    const type = await newType({ name: 'Revisar o código' });
    expect(type).toMatchObject({ workKind: null });
    const path = `/task-types/${type.id}`;
    const res = await call('admin', 'PATCH', path, { workKind: 'review' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const listed = (await call('member', 'GET', '/task-types')).body.items;
    expect(listed.find((item: any) => item.id === type.id)).toMatchObject({ workKind: 'review' });
    const [updated] = await eventsOfType(type.id, 'task_type.updated');
    expect(updated!.payload).toEqual({ before: { workKind: null }, after: { workKind: 'review' } });
    expect((await call('admin', 'PATCH', path, { workKind: 'design' })).status).toBe(400);
  });

  test('an empty body is a 400', async () => {
    const type = await newType({ name: 'Vazio' });
    expect((await call('admin', 'PATCH', `/task-types/${type.id}`, {})).status).toBe(400);
  });
});

describe('GET /task-types', () => {
  test('legacy types without a positive standard effort use two hours; configured times remain', async () => {
    const timed = await newType({ name: 'Analisar requisitos' });
    const untimed = await newType({ name: 'Consultoria livre' });
    await db.update(taskTypes).set({ standardEffortMinutes: 90 }).where(eq(taskTypes.id, timed.id));
    await db
      .update(taskTypes)
      .set({ standardEffortMinutes: null })
      .where(eq(taskTypes.id, untimed.id));

    const listed = (await call('member', 'GET', '/task-types')).body.items;
    const byId = (id: string) => listed.find((item: any) => item.id === id);
    expect(byId(timed.id)).toMatchObject({ standardEffortMinutes: 90 });
    expect(byId(untimed.id)).toMatchObject({ standardEffortMinutes: 120 });
    await db
      .update(taskTypes)
      .set({ standardEffortMinutes: 0 })
      .where(eq(taskTypes.id, untimed.id));
    const zero = (await call('member', 'GET', '/task-types')).body.items;
    expect(zero.find((item: any) => item.id === untimed.id).standardEffortMinutes).toBe(120);
  });
});

describe('editable task type standard effort', () => {
  test('defaults to two hours, saves a custom time and records the change', async () => {
    const type = await newType({ name: 'Tempo padrão' });
    expect(type.standardEffortMinutes).toBe(120);
    const changed = await call('admin', 'PATCH', `/task-types/${type.id}`, {
      standardEffortMinutes: 95,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.standardEffortMinutes).toBe(95);
    const [stored] = await db.select().from(taskTypes).where(eq(taskTypes.id, type.id));
    expect(stored!.standardEffortMinutes).toBe(95);
    const [event] = await eventsOfType(type.id, 'task_type.updated');
    expect(event!.payload).toEqual({
      before: { standardEffortMinutes: 120 },
      after: { standardEffortMinutes: 95 },
    });
    expect(
      (await newType({ name: 'Tempo personalizado', standardEffortMinutes: 45 }))
        .standardEffortMinutes,
    ).toBe(45);
    expect(
      (await call('member', 'PATCH', `/task-types/${type.id}`, { standardEffortMinutes: 60 }))
        .status,
    ).toBe(403);
    expect(
      (await call('otherAdmin', 'PATCH', `/task-types/${type.id}`, { standardEffortMinutes: 60 }))
        .status,
    ).toBe(404);
  });

  test.each([null, 0, -1, 1.5, 60000, '120'])(
    'rejects invalid time %s on create and update',
    async (standardEffortMinutes) => {
      const type = await newType({ name: 'Validação do tempo' });
      expect(
        (await call('admin', 'POST', '/task-types', { name: 'Inválido', standardEffortMinutes }))
          .status,
      ).toBe(400);
      expect(
        (await call('admin', 'PATCH', `/task-types/${type.id}`, { standardEffortMinutes })).status,
      ).toBe(400);
    },
  );
});
