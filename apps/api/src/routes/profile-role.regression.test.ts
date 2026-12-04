// Regression (owner report, 2026-12-03): binding people to the built-in Administrador profile
// left their `users.role` as 'member', and visibility.ts reads the role, so the new
// administrators still saw only their own boards. A built-in profile carries its role: binding
// someone to it, from Usuários (`PATCH /users/:id`) or from Perfis (`PUT .../people`), sets
// the role too, and the `user.profile_assigned` event records the role change. A custom profile
// has no role of its own and leaves the role alone.
import { events, users, type Db } from '@rr/db';
import { builtInRoles, type StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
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
let adminCookie: string;

async function asAdmin(method: 'GET' | 'PATCH' | 'PUT' | 'POST', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: adminCookie },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.body === '' ? null : res.json();
}

async function builtInProfile(role: (typeof builtInRoles)[number]): Promise<string> {
  const body = await asAdmin('GET', '/permission-profiles');
  return body.items.find((profile: any) => profile.builtInRole === role).id;
}

async function roleOf(userId: string): Promise<string> {
  const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId));
  return row!.role;
}

async function profileAssignedPayloads(userId: string): Promise<unknown[]> {
  const rows = (await db
    .select()
    .from(events)
    .where(eq(events.entityId, userId))
    .orderBy(asc(events.seq))) as StoredEvent[];
  return rows.filter((event) => event.type === 'user.profile_assigned').map((e) => e.payload);
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  adminCookie = await loginAs(app, admin);
});

afterAll(async () => {
  await t?.close();
});

test('PATCH /users/:id with the Administrador profile makes the person an admin', async () => {
  const person = await createTestUser(db, admin, { role: 'member' });
  const administrador = await builtInProfile('admin');

  await asAdmin('PATCH', `/users/${person.id}`, { profileId: administrador });

  expect(await roleOf(person.id)).toBe('admin');
  expect(await profileAssignedPayloads(person.id)).toContainEqual({
    before: { profileId: await builtInProfile('member'), role: 'member' },
    after: { profileId: administrador, role: 'admin' },
  });
});

test('Vincular pessoas to a built-in profile sets each person’s role', async () => {
  const first = await createTestUser(db, admin, { role: 'member' });
  const second = await createTestUser(db, admin, { role: 'admin' });
  const gestor = await builtInProfile('manager');

  await asAdmin('PUT', `/permission-profiles/${gestor}/people`, {
    userIds: [first.id, second.id],
  });

  expect(await roleOf(first.id)).toBe('manager');
  expect(await roleOf(second.id)).toBe('manager');
});

test('a custom profile leaves the role as it was', async () => {
  const person = await createTestUser(db, admin, { role: 'manager' });
  const custom = await asAdmin('POST', '/permission-profiles', {
    name: 'Perfil próprio',
    grants: [],
  });

  await asAdmin('PATCH', `/users/${person.id}`, { profileId: custom.id });

  expect(await roleOf(person.id)).toBe('manager');
  expect(await profileAssignedPayloads(person.id)).toContainEqual({
    before: { profileId: await builtInProfile('manager') },
    after: { profileId: custom.id },
  });
});

test('saving the profile a person already has repairs a role left behind', async () => {
  // People bound before this fix hold the Administrador profile with the 'member' role.
  const person = await createTestUser(db, admin, { role: 'member' });
  const administrador = await builtInProfile('admin');
  await db.update(users).set({ profileId: administrador }).where(eq(users.id, person.id));

  await asAdmin('PATCH', `/users/${person.id}`, { profileId: administrador });

  expect(await roleOf(person.id)).toBe('admin');
  expect(await profileAssignedPayloads(person.id)).toContainEqual({
    before: { profileId: administrador, role: 'member' },
    after: { profileId: administrador, role: 'admin' },
  });
});
