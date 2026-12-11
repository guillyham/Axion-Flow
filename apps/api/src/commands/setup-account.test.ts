// install.sh's `admin` / `admin` (owner, 2026-12-07): it manages people and nothing else, makes the
// company's own administrator, and is then deleted for good with DELETE /users/:id, the one
// person ever deleted. The history keeps its rows.
import {
  builtInProfileId,
  companies,
  events,
  projectViewers,
  sessions,
  teamMembers,
  users,
  type Db,
} from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { SETUP_ACCOUNT_PERMISSIONS } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { createInitialAdmin, INITIAL_ADMIN_PASSWORD } from '../initial-admin.js';
import { buildTestApp, createTestProject, loginAs, type TestApp } from '../test/helpers.js';

let db: Db;
let drop: () => Promise<void>;
let t: TestApp;
let setupId: string;
let setupCookie: string;
let administratorProfileId: string;

const owner = { username: 'dona', password: 'a senha da dona' };
/** What the setup account types in Adicionar usuário; the owner then chooses `owner.password`. */
const ownerInitialPassword = 'senha inicial da dona';

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  t = await buildTestApp({ db });
  await createInitialAdmin(db, { company: 'Minha empresa', timezone: 'UTC' });
  const [setup] = await db.select().from(users).where(eq(users.username, 'admin'));
  setupId = setup!.id;
  setupCookie = await loginAs(t.app, { username: 'admin', password: INITIAL_ADMIN_PASSWORD });
  const [company] = await db.select().from(companies);
  administratorProfileId = (await builtInProfileId(db, company!.id, 'admin'))!;
});

afterAll(async () => {
  await t.close();
  await drop();
});

function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  return t.app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload });
}

describe('the setup account', () => {
  test('is marked in the database and told so by /auth/me, with the people switches only', async () => {
    const [row] = await db.select().from(users).where(eq(users.id, setupId));
    expect(row).toMatchObject({ isSetupAccount: true, role: 'admin' });
    expect(row!.profileId).toBe(administratorProfileId);

    const me = (await call(setupCookie, 'GET', '/auth/me')).json();
    expect(me.isSetupAccount).toBe(true);
    expect(me.setupAccountExists).toBe(true);
    expect(me.profile.isAdministrator).toBe(false);
    expect([...me.profile.permissions].sort()).toEqual([...SETUP_ACCOUNT_PERMISSIONS].sort());
  });

  test('reaches only the people routes: boards, tasks and the live feed are closed', async () => {
    for (const url of ['/users', '/teams', '/permission-profiles', `/users/${setupId}`]) {
      expect((await call(setupCookie, 'GET', url)).statusCode, url).toBe(200);
    }
    for (const [method, url] of [
      ['GET', '/boards'],
      ['GET', '/notifications'],
      ['GET', '/clients'],
      ['POST', '/boards'],
      ['POST', '/me/password'],
    ] as const) {
      const res = await call(setupCookie, method, url, method === 'POST' ? {} : undefined);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json().error.details, `${method} ${url}`).toEqual({ reason: 'setup_account' });
    }
  });

  test('cannot be deleted while it is the only administrator', async () => {
    const res = await call(setupCookie, 'DELETE', `/users/${setupId}`);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('last_administrator');
  });

  test('makes the company’s own administrator, but never changes its own profile', async () => {
    const created = await call(setupCookie, 'POST', '/users', {
      username: owner.username,
      password: ownerInitialPassword,
      name: 'Dona',
      role: 'admin',
      profileId: administratorProfileId,
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().isSetupAccount).toBe(false);

    const [company] = await db.select().from(companies);
    const memberProfileId = await builtInProfileId(db, company!.id, 'member');
    const own = await call(setupCookie, 'PATCH', `/users/${setupId}`, {
      profileId: memberProfileId,
    });
    expect(own.statusCode).toBe(403);

    // The initial password is temporary: the owner chooses their own at the first login.
    const firstCookie = await loginAs(t.app, { ...owner, password: ownerInitialPassword });
    const chosen = await call(firstCookie, 'POST', '/me/password', {
      currentPassword: ownerInitialPassword,
      newPassword: owner.password,
    });
    expect(chosen.statusCode, chosen.body).toBe(204);

    const ownerCookie = await loginAs(t.app, owner);
    expect((await call(ownerCookie, 'GET', '/boards')).statusCode).toBe(200);
    expect((await call(ownerCookie, 'GET', '/auth/me')).json()).toMatchObject({
      isSetupAccount: false,
      setupAccountExists: true,
    });
  });

  test('gives any profile, though it holds only the people switches itself', async () => {
    const created = await call(setupCookie, 'POST', '/users', {
      username: 'gestora',
      password: 'a senha da gestora',
      name: 'Gestora',
      role: 'manager',
    });
    expect(created.statusCode, created.body).toBe(201);
  });

  // Regression (permissions review, 2026-12-10): the setup account is Administrador on paper only,
  // so it never counts as the administrator who remains.
  test('cannot leave itself as the only administrator: the company’s own one stays', async () => {
    const [dona] = await db.select().from(users).where(eq(users.username, owner.username));
    const [company] = await db.select().from(companies);
    const memberProfileId = await builtInProfileId(db, company!.id, 'member');

    const deactivated = await call(setupCookie, 'PATCH', `/users/${dona!.id}`, {
      isActive: false,
    });
    const rebound = await call(setupCookie, 'PATCH', `/users/${dona!.id}`, {
      profileId: memberProfileId,
    });

    for (const res of [deactivated, rebound]) {
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json().error.code).toBe('last_administrator');
    }
    const [after] = await db.select().from(users).where(eq(users.id, dona!.id));
    expect(after).toMatchObject({ isActive: true, profileId: administratorProfileId });
  });

  test('nobody else is ever deleted, and a member may not delete', async () => {
    const ownerCookie = await loginAs(t.app, owner);
    const [dona] = await db.select().from(users).where(eq(users.username, 'dona'));
    const person = await call(ownerCookie, 'DELETE', `/users/${dona!.id}`);
    expect(person.statusCode).toBe(422);
    expect(person.json().error.code).toBe('not_setup_account');

    await call(ownerCookie, 'POST', '/users', {
      username: 'membro',
      password: 'a senha do membro',
      name: 'Membro',
      role: 'member',
    });
    const memberCookie = await loginAs(t.app, {
      username: 'membro',
      password: 'a senha do membro',
    });
    expect((await call(memberCookie, 'DELETE', `/users/${setupId}`)).statusCode).toBe(403);
    expect((await call(memberCookie, 'GET', '/auth/me')).json().setupAccountExists).toBe(false);
  });

  // The "!" offers the delete, so it shows only to whoever the delete would let through.
  test('the alert follows how far Desativar pessoas reaches: the setup account or not', async () => {
    const ownerCookie = await loginAs(t.app, owner);
    const created = await call(ownerCookie, 'POST', '/permission-profiles', {
      name: 'Desativa a equipe',
      grants: ['people.deactivate'],
      reaches: { 'people.deactivate': 'team' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const profileId = created.json().id as string;
    const leader = { username: 'lider', password: 'a senha do lider' };
    const person = await call(ownerCookie, 'POST', '/users', {
      ...leader,
      name: 'Líder',
      role: 'member',
      profileId,
    });
    expect(person.statusCode, person.body).toBe(201);
    const alertShown = async () => {
      const cookie = await loginAs(t.app, leader);
      return (await call(cookie, 'GET', '/auth/me')).json().setupAccountExists as boolean;
    };

    expect(await alertShown()).toBe(false);

    const [setup] = await db.select().from(users).where(eq(users.id, setupId));
    const teamId = (await call(ownerCookie, 'POST', '/teams', { name: 'Instalação' })).json().id;
    for (const userId of [setupId, person.json().id as string]) {
      await db.insert(teamMembers).values({ teamId, userId, companyId: setup!.companyId });
    }
    expect(await alertShown()).toBe(true);
    await db.delete(teamMembers).where(eq(teamMembers.teamId, teamId));

    const widened = await call(ownerCookie, 'PATCH', `/permission-profiles/${profileId}`, {
      reaches: { 'people.deactivate': 'all' },
    });
    expect(widened.statusCode, widened.body).toBe(200);
    expect(await alertShown()).toBe(true);
  });

  test('a row of its own it would leave behind stops the delete, changing nothing', async () => {
    const [dona] = await db.select().from(users).where(eq(users.username, 'dona'));
    const projectId = await createTestProject(db, {
      ...owner,
      id: dona!.id,
      companyId: dona!.companyId,
      role: 'admin',
      name: 'Dona',
      email: null,
    });
    await db
      .insert(projectViewers)
      .values({ projectId, userId: setupId, companyId: dona!.companyId });

    const res = await call(await loginAs(t.app, owner), 'DELETE', `/users/${setupId}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('setup_account_in_use');
    expect(await db.select().from(users).where(eq(users.id, setupId))).toHaveLength(1);
    expect(await db.select().from(sessions).where(eq(sessions.userId, setupId))).not.toHaveLength(
      0,
    );

    await db
      .delete(projectViewers)
      .where(and(eq(projectViewers.projectId, projectId), eq(projectViewers.userId, setupId)));
  });

  test('deletes itself for good: its row and sessions go, the history stays and names it', async () => {
    const before = await db.select().from(events).where(eq(events.actorId, setupId));
    expect(before.length).toBeGreaterThan(0);

    const res = await call(setupCookie, 'DELETE', `/users/${setupId}`);
    expect(res.statusCode, res.body).toBe(204);

    expect(await db.select().from(users).where(eq(users.id, setupId))).toEqual([]);
    expect(await db.select().from(sessions).where(eq(sessions.userId, setupId))).toEqual([]);
    expect((await call(setupCookie, 'GET', '/auth/me')).statusCode).toBe(401);
    // Its own actions stay in the permanent history, and the deletion says who it was.
    expect(await db.select().from(events).where(eq(events.actorId, setupId))).toHaveLength(
      before.length + 1,
    );
    const [deleted] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, setupId), eq(events.type, 'user.deleted')));
    expect(deleted!.payload).toEqual({ before: { username: 'admin', name: 'Administrador' } });

    const ownerCookie = await loginAs(t.app, owner);
    expect((await call(ownerCookie, 'GET', '/auth/me')).json().setupAccountExists).toBe(false);
    // The username is free again.
    const again = await call(ownerCookie, 'POST', '/users', {
      username: 'admin',
      name: 'Outro admin',
      role: 'member',
      password: 'senha-inicial-123',
    });
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json().isSetupAccount).toBe(false);
  });
});
