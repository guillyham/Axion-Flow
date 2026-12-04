// Teams managed in the Configurações panel's Equipes tab: renamed, archived (never deleted, spec
// §24: boards keep their team), and their people added and taken off. Creating teams and adding
// people is covered with the rest of the organisation in org.test.ts.
import { events, type Db } from '@rr/db';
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
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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

async function newTeam(name: string): Promise<any> {
  const res = await call('admin', 'POST', '/teams', { name });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

async function teamListed(who: Who, id: string): Promise<any> {
  const res = await call(who, 'GET', '/teams?limit=100');
  return res.body.items.find((team: any) => team.id === id);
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

describe('PATCH /teams/:id', () => {
  test('a new team is not archived, and team.created says so', async () => {
    const team = await newTeam('Suporte');
    expect(team.isArchived).toBe(false);
    const [created] = await eventsOfType(team.id, 'team.created');
    expect(created!.payload).toEqual({ after: { name: 'Suporte', isArchived: false } });
  });

  test('an admin renames a team; team.updated holds only what changed', async () => {
    const team = await newTeam('Produto');
    const res = await call('admin', 'PATCH', `/teams/${team.id}`, { name: ' Produto e UX ' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ name: 'Produto e UX', isArchived: false });

    const [updated] = await eventsOfType(team.id, 'team.updated');
    expect(updated!.payload).toEqual({
      before: { name: 'Produto' },
      after: { name: 'Produto e UX' },
    });
  });

  test('archiving keeps the team, its people and its boards; restoring is recorded too', async () => {
    const team = await newTeam('Legado');
    await call('admin', 'POST', `/teams/${team.id}/members`, { userId: member.id });
    const board = (
      await call('admin', 'POST', '/boards', { name: 'Quadro legado', teamIds: [team.id] })
    ).body;

    await call('admin', 'PATCH', `/teams/${team.id}`, { isArchived: true });
    const listed = await teamListed('member', team.id);
    expect(listed).toMatchObject({ isArchived: true, members: [{ userId: member.id }] });
    // The team's people still see its board.
    expect((await call('member', 'GET', `/boards/${board.id}`)).status).toBe(200);

    await call('admin', 'PATCH', `/teams/${team.id}`, { isArchived: true });
    await call('admin', 'PATCH', `/teams/${team.id}`, { isArchived: false });
    const updates = await eventsOfType(team.id, 'team.updated');
    expect(updates.map((event) => event.payload)).toEqual([
      { before: { isArchived: false }, after: { isArchived: true } },
      { before: { isArchived: true }, after: { isArchived: false } },
    ]);
  });

  test.each(['member', 'guest'] as const)('a %s may not change a team (403)', async (who) => {
    const team = await newTeam(`Fechada ${who}`);
    expect((await call(who, 'PATCH', `/teams/${team.id}`, { name: 'X' })).status).toBe(403);
  });

  test('another company’s admin gets 404; an empty body is a 400', async () => {
    const team = await newTeam('Interna');
    expect((await call('otherAdmin', 'PATCH', `/teams/${team.id}`, { name: 'X' })).status).toBe(
      404,
    );
    expect((await call('admin', 'PATCH', `/teams/${team.id}`, {})).status).toBe(400);
  });
});

describe('DELETE /teams/:id/members/:userId', () => {
  test('an admin takes someone off a team; team.member_removed says who', async () => {
    const team = await newTeam('Atendimento');
    await call('admin', 'POST', `/teams/${team.id}/members`, {
      userId: member.id,
      isManager: true,
    });

    const res = await call('admin', 'DELETE', `/teams/${team.id}/members/${member.id}`);
    expect(res.status).toBe(204);
    expect((await teamListed('admin', team.id)).members).toEqual([]);

    const [removed] = await eventsOfType(team.id, 'team.member_removed');
    expect(removed!.payload).toEqual({ before: { userId: member.id, isManager: true } });
  });

  test('someone who is not in the team is a 404, and nothing is written', async () => {
    const team = await newTeam('Vazia');
    const res = await call('admin', 'DELETE', `/teams/${team.id}/members/${member.id}`);
    expect(res.status).toBe(404);
    expect(await eventsOfType(team.id, 'team.member_removed')).toEqual([]);
  });

  test('a member gets 403; another company’s admin gets 404', async () => {
    const team = await newTeam('Protegida');
    await call('admin', 'POST', `/teams/${team.id}/members`, { userId: member.id });
    const path = `/teams/${team.id}/members/${member.id}`;
    expect((await call('member', 'DELETE', path)).status).toBe(403);
    expect((await call('otherAdmin', 'DELETE', path)).status).toBe(404);
    expect((await teamListed('admin', team.id)).members).toHaveLength(1);
  });
});

describe('the API document', () => {
  test('lists the team routes', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/teams/{id}'] ?? {})).toEqual(['patch', 'delete']);
    expect(Object.keys(doc.paths['/api/v1/teams/{id}/members/{userId}'] ?? {})).toEqual(['delete']);
  });
});
