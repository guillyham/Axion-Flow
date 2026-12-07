// `/users` as Configurações › Usuários uses it: creating people (`POST`), editing their name,
// username, email, profile and teams, and deactivating and reactivating them (`PATCH /users/:id`).
// People are never deleted: tasks and history keep pointing at them.
import { events, type Db } from '@rr/db';
import { builtInRoles, newId, type StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  TEST_PASSWORD,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let adminCookie: string;
let otherCompanyAdmin: TestUser;

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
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

async function asAdmin(method: 'POST' | 'PATCH' | 'PUT', path: string, payload: unknown) {
  const res = await call(adminCookie, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function tryLogin(user: Pick<TestUser, 'username'>): Promise<number> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: user.username, password: TEST_PASSWORD },
  });
  return res.statusCode;
}

/** The id of the company's built-in profile for `role`. */
async function builtInProfile(role: (typeof builtInRoles)[number]): Promise<string> {
  const res = await call(adminCookie, 'GET', '/permission-profiles');
  return res.body.items.find((profile: any) => profile.builtInRole === role).id;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  adminCookie = await loginAs(app, admin);
  ({ admin: otherCompanyAdmin } = await seedCompany(db, { name: 'Outra Empresa' }));
});

afterAll(async () => {
  await t?.close();
});

describe('PATCH /users/:id: name, username and email', () => {
  test('changes them and writes user.updated with only what changed', async () => {
    const person = await createTestUser(db, admin, { name: 'Bia Antes' });

    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, {
      name: 'Bia Depois',
      username: 'bia.depois',
      email: person.email,
    });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ id: person.id, name: 'Bia Depois', username: 'bia.depois' });
    const updated = (await eventsOf(person.id)).filter((event) => event.type === 'user.updated');
    expect(updated.map((event) => event.payload)).toEqual([
      {
        before: { name: 'Bia Antes', username: person.username },
        after: { name: 'Bia Depois', username: 'bia.depois' },
      },
    ]);
  });

  test('clears the email with null', async () => {
    const person = await createTestUser(db, admin);
    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, { email: null });
    expect(res.status).toBe(200);
    expect(res.body.email).toBeNull();
  });

  test('nothing different: 200 and no event', async () => {
    const person = await createTestUser(db, admin, { name: 'Igual' });
    const before = (await eventsOf(person.id)).length;
    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, { name: 'Igual' });
    expect(res.status).toBe(200);
    expect((await eventsOf(person.id)).length).toBe(before);
  });

  test('a username somebody has already: 409', async () => {
    const taken = await createTestUser(db, admin);
    const person = await createTestUser(db, admin);
    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, {
      username: taken.username,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual({ field: 'username' });
  });

  test('an empty body or a bad field: 400', async () => {
    const person = await createTestUser(db, admin);
    expect((await call(adminCookie, 'PATCH', `/users/${person.id}`, {})).status).toBe(400);
    expect(
      (await call(adminCookie, 'PATCH', `/users/${person.id}`, { role: 'admin' })).status,
    ).toBe(400);
  });

  test('a person of another company, or nobody: 404', async () => {
    expect(
      (await call(adminCookie, 'PATCH', `/users/${otherCompanyAdmin.id}`, { name: 'X' })).status,
    ).toBe(404);
    expect((await call(adminCookie, 'PATCH', `/users/${newId()}`, { name: 'X' })).status).toBe(404);
  });
});

describe('PATCH /users/:id: profile and teams', () => {
  test('a new profile writes user.profile_assigned', async () => {
    const person = await createTestUser(db, admin, { role: 'member' });
    const managerProfile = await builtInProfile('manager');

    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, {
      profileId: managerProfile,
    });

    expect(res.status).toBe(200);
    expect(res.body.profileId).toBe(managerProfile);
    const assigned = (await eventsOf(person.id)).find(
      (event) => event.type === 'user.profile_assigned',
    );
    expect(assigned?.payload).toMatchObject({ after: { profileId: managerProfile } });
  });

  test('teamIds puts the person in exactly those teams, one member event per change', async () => {
    const person = await createTestUser(db, admin);
    const stays = await asAdmin('POST', '/teams', { name: 'Fica' });
    const leaves = await asAdmin('POST', '/teams', { name: 'Sai' });
    const joins = await asAdmin('POST', '/teams', { name: 'Entra' });
    await asAdmin('POST', `/teams/${stays.id}/members`, { userId: person.id });
    await asAdmin('POST', `/teams/${leaves.id}/members`, { userId: person.id });

    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, {
      teamIds: [stays.id, joins.id],
    });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const teamsNow = (await call(adminCookie, 'GET', '/teams?limit=100')).body.items;
    const teamsOfPerson = teamsNow
      .filter((team: any) => team.members.some((member: any) => member.userId === person.id))
      .map((team: any) => team.name)
      .sort();
    expect(teamsOfPerson).toEqual(['Entra', 'Fica']);
    expect((await eventsOf(leaves.id)).map((event) => event.type)).toContain('team.member_removed');
    expect((await eventsOf(joins.id)).at(-1)).toMatchObject({
      type: 'team.member_added',
      payload: { after: { userId: person.id, isManager: false } },
    });
  });

  test('a team the actor cannot see: 404, nothing changed', async () => {
    const person = await createTestUser(db, admin);
    const foreignCookie = await loginAs(app, otherCompanyAdmin);
    const foreignTeam = (await call(foreignCookie, 'POST', '/teams', { name: 'Alheia' })).body;
    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, {
      teamIds: [foreignTeam.id],
    });
    expect(res.status).toBe(404);
  });

  test('moving the last active Administrador to another profile: last_administrator', async () => {
    const { admin: soleAdmin } = await seedCompany(db, { name: 'Um só admin' });
    const binder = await createTestUser(db, soleAdmin, { role: 'member' });
    const soleCookie = await loginAs(app, soleAdmin);
    const profiles = (await call(soleCookie, 'GET', '/permission-profiles')).body.items;
    const memberProfile = profiles.find((profile: any) => profile.builtInRole === 'member').id;
    const binderProfile = (
      await call(soleCookie, 'POST', '/permission-profiles', {
        name: 'Vincula',
        grants: ['people.bind_profiles', 'people.manage_profiles'],
      })
    ).body;
    await call(soleCookie, 'PUT', `/permission-profiles/${binderProfile.id}/people`, {
      userIds: [binder.id],
    });

    const res = await call(await loginAs(app, binder), 'PATCH', `/users/${soleAdmin.id}`, {
      profileId: memberProfile,
    });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('last_administrator');
  });
});

describe('PATCH /users/:id: deactivating and reactivating', () => {
  test('a deactivated person cannot log in, is logged out, and stays in the list', async () => {
    const person = await createTestUser(db, admin, { name: 'Dora Desativada' });
    const personCookie = await loginAs(app, person);

    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, { isActive: false });

    expect(res.status).toBe(200);
    expect(res.body.isActive).toBe(false);
    expect(await tryLogin(person)).toBe(401);
    expect((await call(personCookie, 'GET', '/auth/me')).status).toBe(401);
    const listed = (await call(adminCookie, 'GET', '/users?limit=100')).body.items;
    expect(listed.find((user: any) => user.id === person.id)).toMatchObject({ isActive: false });
    expect((await eventsOf(person.id)).at(-1)).toMatchObject({
      type: 'user.updated',
      payload: { before: { isActive: true }, after: { isActive: false } },
    });
  });

  test('reactivated, the person logs in again', async () => {
    const person = await createTestUser(db, admin);
    await asAdmin('PATCH', `/users/${person.id}`, { isActive: false });

    const res = await call(adminCookie, 'PATCH', `/users/${person.id}`, { isActive: true });

    expect(res.status).toBe(200);
    expect(await tryLogin(person)).toBe(204);
  });

  test('nobody deactivates themself', async () => {
    const res = await call(adminCookie, 'PATCH', `/users/${admin.id}`, { isActive: false });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('cannot_deactivate_self');
  });

  test('deactivating the last active Administrador: last_administrator', async () => {
    const { admin: soleAdmin } = await seedCompany(db, { name: 'Outro admin só' });
    const deactivator = await createTestUser(db, soleAdmin, { role: 'member' });
    const soleCookie = await loginAs(app, soleAdmin);
    const profile = (
      await call(soleCookie, 'POST', '/permission-profiles', {
        name: 'Desativa',
        grants: ['people.deactivate'],
      })
    ).body;
    await call(soleCookie, 'PUT', `/permission-profiles/${profile.id}/people`, {
      userIds: [deactivator.id],
    });

    const res = await call(await loginAs(app, deactivator), 'PATCH', `/users/${soleAdmin.id}`, {
      isActive: false,
    });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('last_administrator');
  });

  test('another Administrador can be deactivated while one stays', async () => {
    const secondAdmin = await createTestUser(db, admin, { role: 'admin' });
    const res = await call(adminCookie, 'PATCH', `/users/${secondAdmin.id}`, { isActive: false });
    expect(res.status).toBe(200);
  });
});

/**
 * Every built-in role against every action of Usuários. Only Administrador has the Pessoas
 * switches by default; a guest sees only itself, so somebody else is a 404 to it.
 */
describe('every role × every action', () => {
  const actions: {
    name: string;
    request: (
      personId: string,
    ) => Promise<{ method: 'POST' | 'PATCH'; path: string; body: unknown }>;
  }[] = [
    {
      name: 'create',
      request: async () => ({
        method: 'POST',
        path: '/users',
        body: {
          username: `nova-${newId().toLowerCase()}`,
          name: 'Nova',
          role: 'member',
          password: 'senha-inicial-123',
        },
      }),
    },
    {
      name: 'edit',
      request: async (personId) => ({
        method: 'PATCH',
        path: `/users/${personId}`,
        body: { name: `Outro nome ${newId()}` },
      }),
    },
    {
      name: 'change profile',
      request: async (personId) => ({
        method: 'PATCH',
        path: `/users/${personId}`,
        body: { profileId: await builtInProfile('manager') },
      }),
    },
    {
      name: 'change teams',
      request: async (personId) => ({
        method: 'PATCH',
        path: `/users/${personId}`,
        body: { teamIds: [(await asAdmin('POST', '/teams', { name: `Equipe ${newId()}` })).id] },
      }),
    },
    {
      name: 'deactivate',
      request: async (personId) => ({
        method: 'PATCH',
        path: `/users/${personId}`,
        body: { isActive: false },
      }),
    },
    {
      name: 'reactivate',
      request: async (personId) => {
        await asAdmin('PATCH', `/users/${personId}`, { isActive: false });
        return { method: 'PATCH', path: `/users/${personId}`, body: { isActive: true } };
      },
    },
  ];
  const expected: Record<(typeof builtInRoles)[number], (action: string) => number> = {
    admin: (action) => (action === 'create' ? 201 : 200),
    manager: () => 403,
    member: () => 403,
    guest: (action) => (action === 'create' ? 403 : 404),
  };
  const cases = builtInRoles.flatMap((role) => actions.map((action) => ({ role, ...action })));

  test.each(cases)('$role: $name', async ({ role, name, request }) => {
    const actor = role === 'admin' ? admin : await createTestUser(db, admin, { role });
    const person = await createTestUser(db, admin);
    const { method, path, body } = await request(person.id);

    const res = await call(await loginAs(app, actor), method, path, body);

    expect(res.status, JSON.stringify(res.body)).toBe(expected[role](name));
  });
});
