// The one-command install's first administrator, `admin` / `admin` (owner decision, 2026-12-07),
// and the alert GET /auth/me raises while it stays active.
import { companies, events, users, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { asc, eq } from 'drizzle-orm';
import { executeCommand } from './commands/bus.js';
import { systemActor } from './commands/companies.js';
import { createUser } from './commands/users.js';
import {
  createInitialAdmin,
  INITIAL_ADMIN_PASSWORD,
  INITIAL_ADMIN_USERNAME,
  setInitialAdminPassword,
} from './initial-admin.js';
import { buildTestApp, loginAs, type TestApp } from './test/helpers.js';

let db: Db;
let drop: () => Promise<void>;
let t: TestApp;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  t = await buildTestApp({ db });
});

afterAll(async () => {
  await t.close();
  await drop();
});

const admin = { username: INITIAL_ADMIN_USERNAME, password: INITIAL_ADMIN_PASSWORD };

async function me(cookie: string) {
  const res = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });
  expect(res.statusCode).toBe(200);
  return res.json() as { id: string; initialAdminActive: boolean };
}

describe('the initial administrator', () => {
  test('an empty database gets the company and admin / admin, all through commands', async () => {
    expect(await createInitialAdmin(db, { company: 'Minha empresa', timezone: 'UTC' })).toBe(
      'created',
    );

    const [company] = await db.select().from(companies);
    expect(company).toMatchObject({ name: 'Minha empresa', timezone: 'UTC' });
    const [user] = await db.select().from(users).where(eq(users.username, 'admin'));
    expect(user).toMatchObject({ companyId: company!.id, role: 'admin', isActive: true });
    const history = await db.select().from(events).orderBy(asc(events.seq));
    expect(history.map((event) => event.type)).toEqual([
      'company.created',
      ...Array.from({ length: 4 }, () => 'permission_profile.created'),
      'user.created',
      'user.password_set',
    ]);
    expect(JSON.stringify(history)).not.toContain(user!.passwordHash);

    await expect(loginAs(t.app, admin)).resolves.toMatch(/^rr_session=/);
  });

  test('run again, it changes nothing', async () => {
    const before = await db.select().from(users);
    expect(await createInitialAdmin(db, { company: 'Outra', timezone: 'UTC' })).toBe('exists');
    expect(await db.select().from(users)).toHaveLength(before.length);
    expect(await db.select().from(companies)).toHaveLength(1);
  });

  test('its password command never overwrites a password someone set', async () => {
    const [user] = await db.select().from(users).where(eq(users.username, 'admin'));
    const ctx = { actor: systemActor(user!.companyId), now: new Date() };
    await expect(
      executeCommand(db, ctx, setInitialAdminPassword, { userId: user!.id }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('the alert while admin stays active', () => {
  test('administrators see it until admin is deactivated; others never do', async () => {
    const [company] = await db.select().from(companies);
    const ctx = { actor: systemActor(company!.id), now: new Date() };
    const owner = { username: 'dona', password: 'a senha da dona' };
    await executeCommand(db, ctx, createUser, { ...owner, name: 'Dona', role: 'admin' });
    const member = { username: 'membro', password: 'a senha do membro' };
    await executeCommand(db, ctx, createUser, { ...member, name: 'Membro', role: 'member' });

    const ownerCookie = await loginAs(t.app, owner);
    const memberCookie = await loginAs(t.app, member);
    expect((await me(ownerCookie)).initialAdminActive).toBe(true);
    expect((await me(await loginAs(t.app, admin))).initialAdminActive).toBe(true);
    expect((await me(memberCookie)).initialAdminActive).toBe(false);

    const [initial] = await db.select().from(users).where(eq(users.username, 'admin'));
    const deactivated = await t.app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${initial!.id}`,
      headers: { cookie: ownerCookie },
      payload: { isActive: false },
    });
    expect(deactivated.statusCode).toBe(200);
    expect((await me(ownerCookie)).initialAdminActive).toBe(false);
  });
});
