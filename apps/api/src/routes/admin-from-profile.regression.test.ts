// Regression (hardening, 2026-12-07): administrator rights come from the permission
// profile, never from `users.role` alone, and the people switches a company delegates (Convidar
// pessoas, Vincular perfis, Gerenciar perfis) never lead to Administrador.
//
// - An administrator moved to a custom profile stops seeing what only administrators see:
//   visibility.ts asks whether the person's profile is Administrador, and the move also turns
//   their role into `member` (a custom profile never keeps the `admin` role).
// - `POST /users` with `people.invite` alone creates members and guests only; another role needs
//   `people.bind_profiles`, and an administrator only an administrator creates.
// - Binding anyone to Administrador, or binding oneself to any profile, needs an administrator.
// - Giving a profile a switch the actor does not hold, or changing the actor's own profile, needs
//   an administrator.
// - Giving someone, or a bot, a profile with a switch or a reach the actor does not hold needs an
//   administrator too (permission-matrix.test.ts has every way of giving one).
import { events, users, type Db } from '@rr/db';
import { permissionKeyList, type PermissionKey, type StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { alignRolesOfEveryCompany } from '../maintenance/align-roles.js';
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
let adminCookie: string;
let administradorId: string;

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';

async function call(cookie: string, method: Method, path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function asAdmin(method: Method, path: string, payload?: object) {
  const res = await call(adminCookie, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

let sequence = 0;
const unique = (prefix: string) => `${prefix} ${++sequence}`;

/** A custom profile with exactly these switches, made by the administrator. */
async function customProfile(grants: PermissionKey[]): Promise<string> {
  const profile = await asAdmin('POST', '/permission-profiles', { name: unique('Perfil'), grants });
  return profile.id;
}

/** A new person of `role`, bound by the administrator to a custom profile with `grants`. */
async function personWith(grants: PermissionKey[], role: TestUser['role'] = 'member') {
  const profileId = await customProfile(grants);
  const person = await createTestUser(db, admin, { role });
  await asAdmin('PATCH', `/users/${person.id}`, { profileId });
  return { person, profileId, cookie: await loginAs(app, person) };
}

async function storedPerson(userId: string) {
  const [row] = await db
    .select({ role: users.role, profileId: users.profileId })
    .from(users)
    .where(eq(users.id, userId));
  return row!;
}

async function profileAssignedPayloads(userId: string): Promise<unknown[]> {
  const rows = (await db
    .select()
    .from(events)
    .where(eq(events.entityId, userId))
    .orderBy(asc(events.seq))) as StoredEvent[];
  return rows.filter((event) => event.type === 'user.profile_assigned').map((e) => e.payload);
}

const ADMINISTRATOR_ONLY = { code: 'forbidden', details: { reason: 'administrator_only' } };

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  adminCookie = await loginAs(app, admin);
  const profiles = await asAdmin('GET', '/permission-profiles');
  administradorId = profiles.items.find((profile: any) => profile.builtInRole === 'admin').id;
});

afterAll(async () => {
  await t?.close();
});

describe('administrator rights come from the profile', () => {
  test('an admin moved to a custom profile no longer sees what only administrators see', async () => {
    const hiddenBoard = await asAdmin('POST', '/boards', { name: 'Quadro da diretoria' });
    const { cookie } = await personWith([], 'admin');

    const board = await call(cookie, 'GET', `/boards/${hiddenBoard.id}`);
    const emailSettings = await call(cookie, 'GET', '/company/email-settings');
    const errorGroups = await call(cookie, 'GET', '/error-groups');
    expect([board.status, emailSettings.status, errorGroups.status]).toEqual([404, 404, 404]);
  });

  test('a stored role of admin alone gives no administrator rights', async () => {
    // A row from before the fix: the role still says admin, the profile does not.
    const hiddenBoard = await asAdmin('POST', '/boards', { name: 'Quadro reservado' });
    const { person, cookie } = await personWith([]);
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, person.id));

    const board = await call(cookie, 'GET', `/boards/${hiddenBoard.id}`);
    const emailSettings = await call(cookie, 'GET', '/company/email-settings');
    const errorGroups = await call(cookie, 'GET', '/error-groups');
    expect([board.status, emailSettings.status, errorGroups.status]).toEqual([404, 404, 404]);
  });

  test('moving an admin to a custom profile makes them a member, and the event says so', async () => {
    const former = await createTestUser(db, admin, { role: 'admin' });
    const profileId = await customProfile(['tasks.create']);

    await asAdmin('PATCH', `/users/${former.id}`, { profileId });

    expect(await storedPerson(former.id)).toEqual({ role: 'member', profileId });
    expect(await profileAssignedPayloads(former.id)).toContainEqual({
      before: { profileId: administradorId, role: 'admin' },
      after: { profileId, role: 'member' },
    });
  });

  test('Vincular pessoas to a custom profile also turns an admin into a member', async () => {
    const former = await createTestUser(db, admin, { role: 'admin' });
    const profileId = await customProfile([]);

    await asAdmin('PUT', `/permission-profiles/${profileId}/people`, { userIds: [former.id] });

    expect(await storedPerson(former.id)).toEqual({ role: 'member', profileId });
  });

  test('POST /users refuses the admin role with a profile that is not Administrador', async () => {
    const profileId = await customProfile([]);
    const res = await call(adminCookie, 'POST', '/users', {
      username: `admin-${unique('x').replace(' ', '-')}`,
      name: 'Admin de mentira',
      role: 'admin',
      profileId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
  });

  test('POST /users refuses a role that is not the one of the chosen built-in profile', async () => {
    const res = await call(adminCookie, 'POST', '/users', {
      username: `membro-${unique('x').replace(' ', '-')}`,
      name: 'Membro no Administrador',
      role: 'member',
      profileId: administradorId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
  });
});

describe('rows whose role disagrees with the profile, from before the fix', () => {
  test('the API start puts each role back in step with the profile, with its event', async () => {
    const formerAdmin = await personWith([]);
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, formerAdmin.person.id));
    const unrepairedAdmin = await createTestUser(db, admin, { role: 'member' });
    await db
      .update(users)
      .set({ profileId: administradorId })
      .where(eq(users.id, unrepairedAdmin.id));

    expect(await alignRolesOfEveryCompany(db)).toBeGreaterThanOrEqual(2);

    expect(await storedPerson(formerAdmin.person.id)).toEqual({
      role: 'member',
      profileId: formerAdmin.profileId,
    });
    expect(await profileAssignedPayloads(formerAdmin.person.id)).toContainEqual({
      before: { profileId: formerAdmin.profileId, role: 'admin' },
      after: { profileId: formerAdmin.profileId, role: 'member' },
    });
    expect((await storedPerson(unrepairedAdmin.id)).role).toBe('admin');
    expect(await alignRolesOfEveryCompany(db)).toBe(0);
  });
});

describe('Convidar pessoas (people.invite)', () => {
  const newPerson = (role: string, extra: object = {}) => ({
    username: `convite-${++sequence}`,
    name: 'Pessoa convidada',
    role,
    password: 'senha-convidada-123',
    ...extra,
  });

  test('a profile with only people.invite cannot create an administrator', async () => {
    const { cookie } = await personWith(['people.invite']);
    const res = await call(cookie, 'POST', '/users', newPerson('admin'));
    expect(res.status, JSON.stringify(res.body)).toBe(403);
  });

  test('alone, it invites members and guests', async () => {
    const { cookie } = await personWith(['people.invite']);
    expect((await call(cookie, 'POST', '/users', newPerson('member'))).status).toBe(201);
    expect((await call(cookie, 'POST', '/users', newPerson('guest'))).status).toBe(201);
  });

  test('alone, it cannot choose the Gerente role: that is binding a profile', async () => {
    const { cookie } = await personWith(['people.invite']);
    const res = await call(cookie, 'POST', '/users', newPerson('manager'));
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ details: { permission: 'people.bind_profiles' } });
  });

  test('with people.bind_profiles too, it still cannot create an administrator', async () => {
    const { cookie } = await personWith(['people.invite', 'people.bind_profiles']);
    const byRole = await call(cookie, 'POST', '/users', newPerson('admin'));
    const byProfile = await call(
      cookie,
      'POST',
      '/users',
      newPerson('admin', { profileId: administradorId }),
    );
    expect([byRole.status, byProfile.status]).toEqual([403, 403]);
    expect(byRole.body.error).toMatchObject(ADMINISTRATOR_ONLY);
    expect(byProfile.body.error).toMatchObject(ADMINISTRATOR_ONLY);
  });

  test('an administrator creates an administrator', async () => {
    const res = await call(adminCookie, 'POST', '/users', newPerson('admin'));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });
});

describe('Vincular perfis (people.bind_profiles)', () => {
  test('a profile with only people.bind_profiles cannot bind itself to Administrador', async () => {
    const { person, cookie } = await personWith(['people.bind_profiles']);
    const res = await call(cookie, 'PUT', `/permission-profiles/${administradorId}/people`, {
      userIds: [person.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error).toMatchObject(ADMINISTRATOR_ONLY);
    expect((await storedPerson(person.id)).profileId).not.toBe(administradorId);
  });

  test('nor anyone else, from Perfis or from Usuários', async () => {
    const { cookie } = await personWith(['people.bind_profiles']);
    const other = await createTestUser(db, admin, { role: 'member' });
    const fromProfiles = await call(
      cookie,
      'PUT',
      `/permission-profiles/${administradorId}/people`,
      { userIds: [other.id] },
    );
    const fromUsers = await call(cookie, 'PATCH', `/users/${other.id}`, {
      profileId: administradorId,
    });
    expect([fromProfiles.status, fromUsers.status]).toEqual([403, 403]);
    expect((await storedPerson(other.id)).role).toBe('member');
  });

  test('nobody but an administrator binds themself to another profile', async () => {
    const richer = await customProfile(['people.bind_profiles', 'people.manage_profiles']);
    const { person, cookie } = await personWith(['people.bind_profiles']);
    const fromProfiles = await call(cookie, 'PUT', `/permission-profiles/${richer}/people`, {
      userIds: [person.id],
    });
    const fromUsers = await call(cookie, 'PATCH', `/users/${person.id}`, { profileId: richer });
    expect([fromProfiles.status, fromUsers.status]).toEqual([403, 403]);
    expect(fromProfiles.body.error).toMatchObject(ADMINISTRATOR_ONLY);
  });

  test('it still binds other people to the other profiles', async () => {
    const target = await customProfile([]);
    const { cookie } = await personWith(['people.bind_profiles']);
    const other = await createTestUser(db, admin, { role: 'member' });
    const res = await call(cookie, 'PUT', `/permission-profiles/${target}/people`, {
      userIds: [other.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  // Regression (docs/permissions.md P1, 2026-12-11): binding had no ceiling, so two people with
  // Vincular perfis could each move the other to a profile with every switch.
  test('two people with it cannot raise each other to a profile beyond their own', async () => {
    const richest = await customProfile([...permissionKeyList]);
    const first = await personWith(['people.bind_profiles']);
    const second = await personWith(['people.bind_profiles']);

    const fromProfiles = await call(first.cookie, 'PUT', `/permission-profiles/${richest}/people`, {
      userIds: [second.person.id],
    });
    const fromUsers = await call(second.cookie, 'PATCH', `/users/${first.person.id}`, {
      profileId: richest,
    });

    expect([fromProfiles.status, fromUsers.status]).toEqual([403, 403]);
    expect((await storedPerson(second.person.id)).profileId).toBe(second.profileId);
    expect((await storedPerson(first.person.id)).profileId).toBe(first.profileId);
  });

  test('a bot is bound to Administrador only by an administrator', async () => {
    const { cookie } = await personWith(['integrations.api_tokens', 'people.bind_profiles']);
    const res = await call(cookie, 'POST', '/integrations/bots', {
      name: 'Robô administrador',
      profileId: administradorId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error).toMatchObject(ADMINISTRATOR_ONLY);
  });
});

describe('Gerenciar perfis (people.manage_profiles)', () => {
  test('a profile with only people.manage_profiles cannot add switches to its own profile', async () => {
    const { profileId, cookie } = await personWith(['people.manage_profiles']);
    const res = await call(cookie, 'PATCH', `/permission-profiles/${profileId}`, {
      grants: ['people.manage_profiles', 'people.bind_profiles'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error).toMatchObject(ADMINISTRATOR_ONLY);
  });

  test('nor change anything else of its own profile', async () => {
    const { profileId, cookie } = await personWith(['people.manage_profiles']);
    const res = await call(cookie, 'PATCH', `/permission-profiles/${profileId}`, {
      name: unique('Meu perfil'),
    });
    expect(res.status).toBe(403);
  });

  test('it cannot give another profile a switch it does not hold', async () => {
    const other = await customProfile([]);
    const { cookie } = await personWith(['people.manage_profiles']);
    const res = await call(cookie, 'PATCH', `/permission-profiles/${other}`, {
      grants: ['people.bind_profiles'],
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject(ADMINISTRATOR_ONLY);
  });

  test('nor create a profile with one, or copy Administrador', async () => {
    const { cookie } = await personWith(['people.manage_profiles']);
    const withSwitch = await call(cookie, 'POST', '/permission-profiles', {
      name: unique('Perfil novo'),
      grants: ['people.bind_profiles'],
    });
    const copy = await call(cookie, 'POST', '/permission-profiles', {
      name: unique('Cópia do Administrador'),
      copyOfProfileId: administradorId,
    });
    expect([withSwitch.status, copy.status]).toEqual([403, 403]);
  });

  test('it gives other profiles the switches it holds, and takes any away', async () => {
    const other = await customProfile(['reports.custom']);
    const { cookie } = await personWith(['people.manage_profiles', 'tasks.create']);
    const res = await call(cookie, 'PATCH', `/permission-profiles/${other}`, {
      grants: ['tasks.create'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  test('an administrator changes any profile', async () => {
    const other = await customProfile([]);
    const res = await call(adminCookie, 'PATCH', `/permission-profiles/${other}`, {
      grants: ['people.bind_profiles', 'people.manage_profiles'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });
});
