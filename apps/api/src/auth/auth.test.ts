import { createHash } from 'node:crypto';
import { apiTokens, events, sessions, users, type Db } from '@rr/db';
import { newId, permissionKeyList, reachesOfHolder, type StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createCompany, systemActor } from '../commands/companies.js';
import { executeCommand } from '../commands/bus.js';
import { createUser } from '../commands/users.js';
import {
  actorFor,
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { createSession, SESSION_COOKIE } from './sessions.js';
import { createApiToken } from './tokens.js';

const DAY = 24 * 60 * 60 * 1000;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let company: { id: string; name: string; timezone: string };
let admin: TestUser;
let member: TestUser;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ company, admin, member } = await seedCompany(db));
});

afterAll(async () => {
  await t.close();
});

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function login(username: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username, password },
  });
}

function me(headers: Record<string, string>) {
  return app.inject({ method: 'GET', url: '/api/v1/auth/me', headers });
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function createToken(cookie: string, body: Record<string, unknown>) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/api-tokens',
    headers: { cookie },
    payload: body,
  });
  return { res, body: res.json() };
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

/** The session row behind a `rr_session=<token>` cookie string. */
async function sessionOf(cookie: string) {
  const token = cookie.slice(cookie.indexOf('=') + 1);
  const [row] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, sha256(token)));
  return { token, row: row! };
}

// ---- Passwords --------------------------------------------------------------------------------

describe('passwords', () => {
  test('hashes with argon2id and a fresh salt, and verifies', async () => {
    const hash = await hashPassword('senha correta 🚀');
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await hashPassword('senha correta 🚀')).not.toBe(hash);
    expect(await verifyPassword(hash, 'senha correta 🚀')).toBe(true);
    expect(await verifyPassword(hash, 'senha errada')).toBe(false);
  });

  test('a stored value that is not a hash verifies as false instead of throwing', async () => {
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(await verifyPassword('', 'x')).toBe(false);
  });
});

// ---- Login, /me, logout -----------------------------------------------------------------------

describe('login', () => {
  test('login with correct password sets rr_session; /me returns the user', async () => {
    const res = await login(admin.username, admin.password);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');

    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie.secure).toBeUndefined();
    expect(cookie.maxAge).toBe(30 * 24 * 60 * 60);
    // 32 random bytes, base64url.
    expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const profile = await me({ cookie: `${SESSION_COOKIE}=${cookie.value}` });
    expect(profile.statusCode).toBe(200);
    expect(profile.json()).toEqual({
      id: admin.id,
      name: admin.name,
      username: admin.username,
      email: admin.email,
      photoUrl: null,
      mustChangePassword: false,
      role: 'admin',
      setupAccountExists: false,
      isSetupAccount: false,
      sharedTabs: [],
      // An administrator manages backups, and this company has set none up: the top bar's alert.
      backupProblem: 'not_configured',
      profile: {
        id: expect.any(String),
        name: 'Administrador (P.O.)',
        isAdministrator: true,
        permissions: [...permissionKeyList],
        // Administrador: every switch at its widest.
        reaches: reachesOfHolder({ isAdministrator: true, permissions: [], reaches: {} }),
      },
      preferences: {
        theme: 'dark',
        boardId: null,
        taskTabs: [],
        openDoneStages: [],
        onlyMyTasks: false,
        systemNotifications: false,
        hiddenCardFieldsByBoard: {},
        projectListColumns: null,
        clientListColumns: null,
        openTasksIn: 'goToTab',
        descriptionAutosaveMinutes: 5,
        priorityOnPlay: 'staysFirst',
        tabMiddleClick: 'closeTab',
        closeModalsOnOutsideClick: false,
        openScreensInTabs: false,
        screenTabs: [],
      },
    });
  });

  test('the username is matched without regard to case or surrounding spaces', async () => {
    const res = await login(`  ${admin.username.toUpperCase()} `, admin.password);
    expect(res.statusCode).toBe(204);
  });

  test('the email does not log in: there is no email login', async () => {
    const res = await login(admin.email!, admin.password);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: 'unauthenticated', message: 'Invalid username or password' },
    });
  });

  test('a person without an email logs in with their username', async () => {
    const withoutEmail = await createTestUser(db, admin, { email: null });
    expect((await login(withoutEmail.username, withoutEmail.password)).statusCode).toBe(204);
  });

  test('only the SHA-256 of the session token is stored; the login is in the history', async () => {
    const cookie = await loginAs(app, member);
    const { token, row } = await sessionOf(cookie);

    expect(row.id).toMatch(ULID);
    expect(row.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.expiresAt.getTime() - t.clock.now().getTime()).toBe(30 * DAY);

    const history = await eventsOf(row.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      type: 'session.created',
      entityType: 'session',
      actorType: 'user',
      actorId: member.id,
      companyId: company.id,
      payload: { after: { userId: member.id, expiresAt: row.expiresAt.toISOString() } },
    });
    expect(JSON.stringify(history)).not.toContain(token);
    expect(JSON.stringify(history)).not.toContain(row.tokenHash);
  });

  test('the cookie is Secure in production', async () => {
    const production = await buildTestApp({ nodeEnv: 'production', db });
    try {
      const res = await production.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: admin.username, password: admin.password },
      });
      expect(res.statusCode).toBe(204);
      expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toMatchObject({
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
      });
    } finally {
      await production.close();
    }
  });

  test('wrong password and unknown username both → 401 with the same message', async () => {
    const wrong = await login(admin.username, 'not the password');
    const unknown = await login('ninguem', 'not the password');

    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual({
      error: { code: 'unauthenticated', message: 'Invalid username or password' },
    });
    expect(unknown.body).toBe(wrong.body);
    expect(wrong.cookies).toEqual([]);
    expect(unknown.cookies).toEqual([]);
  });

  test('unknown username takes about as long as a wrong password', async () => {
    const timeLogin = async (username: string) => {
      // Hours apart, so the failed-login pauses (login-throttle.ts) are over and every attempt
      // checks the password.
      t.clock.advance(3 * 60 * 60 * 1000);
      const start = performance.now();
      await login(username, 'not the password');
      return performance.now() - start;
    };
    const median = (times: number[]) => times.sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
    await timeLogin(admin.username); // warm-up
    // The two kinds of login take turns, so a slow moment on a busy machine (other test runs)
    // slows both alike instead of one batch; this test used to fail on main under load.
    const wrongTimes: number[] = [];
    const unknownTimes: number[] = [];
    for (let i = 0; i < 9; i++) {
      wrongTimes.push(await timeLogin(admin.username));
      unknownTimes.push(await timeLogin('ninguem'));
    }
    const wrong = median(wrongTimes);
    const unknown = median(unknownTimes);

    // Without the dummy hash check an unknown username answers in a fraction of the time.
    expect(unknown / wrong).toBeGreaterThan(0.5);
    expect(unknown / wrong).toBeLessThan(2);
  });

  test('inactive user cannot log in', async () => {
    const inactive = await createTestUser(db, admin, { isActive: false });
    const res = await login(inactive.username, inactive.password);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: 'unauthenticated', message: 'Invalid username or password' },
    });
  });

  test('a user without a password cannot log in', async () => {
    const { result } = await executeCommand(
      db,
      { actor: actorFor(admin), now: new Date() },
      createUser,
      {
        username: `sem-senha-${newId().toLowerCase()}`,
        name: 'Sem Senha',
        role: 'member',
      },
    );
    expect((await login(result.username, '')).statusCode).toBe(400);
    expect((await login(result.username, 'qualquer coisa')).statusCode).toBe(401);
  });

  test('a malformed body → 400 validation, in the common error shape', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: admin.username },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'validation', details: { issues: [{ path: 'password' }] } },
    });
  });
});

describe('sessions', () => {
  test('/me without credentials → 401', async () => {
    const res = await me({});
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: 'unauthenticated', message: 'Authentication required' },
    });
    expect((await me({ cookie: `${SESSION_COOKIE}=${'x'.repeat(43)}` })).statusCode).toBe(401);
  });

  test('logout revokes: the same cookie then gets 401', async () => {
    const cookie = await loginAs(app, member);
    expect((await me({ cookie })).statusCode).toBe(200);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toMatchObject({ value: '' });

    expect((await me({ cookie })).statusCode).toBe(401);

    const { row } = await sessionOf(cookie);
    expect(row.revokedAt).not.toBeNull();
    const history = await eventsOf(row.id);
    expect(history.map((e) => e.type)).toEqual(['session.created', 'session.revoked']);
    expect(history[1]).toMatchObject({
      entityType: 'session',
      entityId: row.id,
      actorType: 'user',
      actorId: member.id,
      payload: { userId: member.id },
    });

    // A second logout with the dead cookie is harmless and writes nothing.
    const again = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie },
    });
    expect(again.statusCode).toBe(204);
    expect(await eventsOf(row.id)).toHaveLength(2);
  });

  test('logout ends only that session', async () => {
    const first = await loginAs(app, member);
    const second = await loginAs(app, member);
    await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie: first } });
    expect((await me({ cookie: first })).statusCode).toBe(401);
    expect((await me({ cookie: second })).statusCode).toBe(200);
  });

  test('an expired session → 401', async () => {
    const cookie = await loginAs(app, member);
    try {
      t.clock.advance(30 * DAY - 1000);
      expect((await me({ cookie })).statusCode).toBe(200);
      // That request was inside the last 15 days, so the session now ends 30 days after it.
      t.clock.advance(30 * DAY - 1000);
      expect((await me({ cookie })).statusCode).toBe(200);
      t.clock.advance(30 * DAY + 1000);
      const expired = await me({ cookie });
      expect(expired.statusCode).toBe(401);
      expect(expired.cookies).toEqual([]);
    } finally {
      t.clock.reset();
    }
  });

  test('the expiry slides: extended only when less than 15 days are left', async () => {
    const cookie = await loginAs(app, member);
    const { row: atLogin } = await sessionOf(cookie);
    try {
      t.clock.advance(14 * DAY);
      const early = await me({ cookie });
      expect(early.statusCode).toBe(200);
      expect(early.cookies).toEqual([]);
      expect((await sessionOf(cookie)).row.expiresAt).toEqual(atLogin.expiresAt);

      t.clock.advance(2 * DAY);
      const late = await me({ cookie });
      expect(late.statusCode).toBe(200);
      // The browser gets the cookie again with a fresh 30 days.
      expect(late.cookies.find((c) => c.name === SESSION_COOKIE)).toMatchObject({
        value: cookie.slice(cookie.indexOf('=') + 1),
        maxAge: 30 * 24 * 60 * 60,
        httpOnly: true,
      });
      const { row } = await sessionOf(cookie);
      expect(row.expiresAt.getTime()).toBe(t.clock.now().getTime() + 30 * DAY);

      const history = await eventsOf(row.id);
      expect(history.map((e) => e.type)).toEqual(['session.created', 'session.updated']);
      expect(history[1]!.payload).toEqual({
        before: { expiresAt: atLogin.expiresAt.toISOString() },
        after: { expiresAt: row.expiresAt.toISOString() },
      });
    } finally {
      t.clock.reset();
    }
  });

  test('a user made inactive gets 401 on the very next request, by cookie and by token', async () => {
    const user = await createTestUser(db, admin);
    const cookie = await loginAs(app, user);
    const { body } = await createToken(cookie, { kind: 'personal', name: 'CLI' });
    expect((await me({ cookie })).statusCode).toBe(200);
    expect((await me(bearer(body.token))).statusCode).toBe(200);

    // No command deactivates a user yet (users endpoints are a later task), so the test sets
    // the flag itself.
    await db.update(users).set({ isActive: false }).where(eq(users.id, user.id));

    expect((await me({ cookie })).statusCode).toBe(401);
    expect((await me(bearer(body.token))).statusCode).toBe(401);
  });

  test('createSession gives a working token and refuses an inactive or unknown user', async () => {
    const session = await createSession(db, member.id);
    expect(session.id).toMatch(ULID);
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
    expect((await me({ cookie: `${SESSION_COOKIE}=${session.token}` })).statusCode).toBe(200);

    const inactive = await createTestUser(db, admin, { isActive: false });
    await expect(createSession(db, inactive.id)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(createSession(db, newId())).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});

// ---- API tokens -------------------------------------------------------------------------------

describe('API tokens', () => {
  test('personal token authenticates as its user; revoked token → 401 on the very next request', async () => {
    const cookie = await loginAs(app, member);
    const { res, body } = await createToken(cookie, { kind: 'personal', name: 'Meu script' });
    expect(res.statusCode).toBe(201);
    expect(body).toMatchObject({
      kind: 'personal',
      name: 'Meu script',
      userId: member.id,
      scopes: ['read:all', 'write:all'],
    });
    expect(body.id).toMatch(ULID);
    expect(body.token).toMatch(/^rrp_[A-Za-z0-9_-]{43}$/);

    const profile = await me(bearer(body.token));
    expect(profile.statusCode).toBe(200);
    expect(profile.json()).toMatchObject({ id: member.id, role: 'member' });

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/api-tokens/${body.id}`,
      headers: { cookie },
    });
    expect(del.statusCode).toBe(204);
    expect((await me(bearer(body.token))).statusCode).toBe(401);

    const history = await eventsOf(body.id);
    expect(history.map((e) => e.type)).toEqual(['api_token.created', 'api_token.revoked']);
    expect(history[0]!.payload).toEqual({
      after: {
        kind: 'personal',
        userId: member.id,
        name: 'Meu script',
        scopes: ['read:all', 'write:all'],
        explicitValue: false,
      },
    });
    expect(history[1]).toMatchObject({
      entityType: 'api_token',
      actorId: member.id,
      payload: { kind: 'personal', userId: member.id },
    });

    // Gone: a second delete finds nothing.
    const again = await app.inject({
      method: 'DELETE',
      url: `/api/v1/api-tokens/${body.id}`,
      headers: { cookie },
    });
    expect(again.statusCode).toBe(404);
  });

  test('only the token hash is stored', async () => {
    const cookie = await loginAs(app, admin);
    const { body } = await createToken(cookie, {
      kind: 'service',
      name: 'Integração',
      scopes: ['read:all'],
      explicitValue: 'legacy-app-key-0123456789abcdef',
    });
    for (const token of [body.token as string, 'legacy-app-key-0123456789abcdef']) {
      expect(token.length).toBeGreaterThan(20);
    }

    const [row] = await db.select().from(apiTokens).where(eq(apiTokens.id, body.id));
    expect(row!.tokenHash).toBe(sha256(body.token));
    expect(row!.tokenHash).not.toBe(body.token);
    // The plaintext is in no column of the row and nowhere in the history.
    expect(JSON.stringify(row)).not.toContain(body.token);
    const history = await eventsOf(body.id);
    expect(history).toHaveLength(1);
    expect(JSON.stringify(history)).not.toContain(body.token);
    expect(JSON.stringify(history)).not.toContain(row!.tokenHash);
  });

  test('the plaintext is returned exactly once: the list never has it', async () => {
    const cookie = await loginAs(app, member);
    const { body } = await createToken(cookie, { kind: 'personal', name: 'Uma vez' });

    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/api-tokens',
      headers: { cookie },
    });
    expect(list.statusCode).toBe(200);
    const item = list.json().items.find((i: { id: string }) => i.id === body.id);
    expect(item).toEqual({
      id: body.id,
      kind: 'personal',
      name: 'Uma vez',
      userId: member.id,
      scopes: ['read:all', 'write:all'],
      lastUsedAt: null,
      createdAt: body.createdAt,
    });
    expect(list.body).not.toContain(body.token);
    expect(list.body).not.toContain(sha256(body.token));
  });

  test('explicitValue is rejected for non-admins (403) and accepted for admins', async () => {
    const value = `runrun-user-token-${newId()}`;

    const memberCookie = await loginAs(app, member);
    const refused = await createToken(memberCookie, {
      kind: 'personal',
      name: 'Chave antiga',
      explicitValue: value,
    });
    expect(refused.res.statusCode).toBe(403);
    expect(refused.body.error.code).toBe('forbidden');
    expect((await me(bearer(value))).statusCode).toBe(401);

    const adminCookie = await loginAs(app, admin);
    const accepted = await createToken(adminCookie, {
      kind: 'personal',
      name: 'Chave antiga',
      userId: member.id,
      explicitValue: value,
    });
    expect(accepted.res.statusCode).toBe(201);
    // Stored and returned exactly as given: no prefix, so the old integration keeps its key.
    expect(accepted.body.token).toBe(value);
    expect(accepted.body.userId).toBe(member.id);
    expect((await me(bearer(value))).json()).toMatchObject({ id: member.id });
    expect((await eventsOf(accepted.body.id))[0]!.payload).toMatchObject({
      after: { explicitValue: true },
    });

    // The same value cannot be registered twice.
    const duplicate = await createToken(adminCookie, {
      kind: 'personal',
      name: 'De novo',
      explicitValue: value,
    });
    expect(duplicate.res.statusCode).toBe(409);
    expect(duplicate.body.error.code).toBe('conflict');
    expect(JSON.stringify(duplicate.body)).not.toContain(value);

    // Too short to be a secret.
    const weak = await createToken(adminCookie, {
      kind: 'personal',
      name: 'Fraca',
      explicitValue: 'abc',
    });
    expect(weak.res.statusCode).toBe(400);
  });

  test('service tokens are admin-only and act as a service, not as a user', async () => {
    const memberCookie = await loginAs(app, member);
    const refused = await createToken(memberCookie, {
      kind: 'service',
      name: 'CI',
      scopes: ['read:all'],
    });
    expect(refused.res.statusCode).toBe(403);

    const adminCookie = await loginAs(app, admin);
    const noScopes = await createToken(adminCookie, { kind: 'service', name: 'CI' });
    expect(noScopes.res.statusCode).toBe(400);
    const badScope = await createToken(adminCookie, {
      kind: 'service',
      name: 'CI',
      scopes: ['root'],
    });
    expect(badScope.res.statusCode).toBe(400);

    const { res, body } = await createToken(adminCookie, {
      kind: 'service',
      name: 'CI',
      scopes: ['read:all'],
    });
    expect(res.statusCode).toBe(201);
    expect(body).toMatchObject({ kind: 'service', userId: null, scopes: ['read:all'] });
    expect(body.token).toMatch(/^rrs_[A-Za-z0-9_-]{43}$/);

    // Authenticated (not 401), but there is no user behind it.
    const profile = await me(bearer(body.token));
    expect(profile.statusCode).toBe(403);
    // A service token cannot mint or list tokens.
    const viaToken = await app.inject({
      method: 'POST',
      url: '/api/v1/api-tokens',
      headers: bearer(body.token),
      payload: { kind: 'service', name: 'Filho', scopes: ['read:all'] },
    });
    expect(viaToken.statusCode).toBe(403);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/api-tokens/${body.id}`,
      headers: { cookie: adminCookie },
    });
    expect(del.statusCode).toBe(204);
    expect((await me(bearer(body.token))).statusCode).toBe(401);
    expect((await eventsOf(body.id))[1]).toMatchObject({
      type: 'api_token.revoked',
      payload: { kind: 'service', userId: null },
    });
  });

  test('a member sees and deletes only their own tokens; an admin, all of the company', async () => {
    const other = await createTestUser(db, admin);
    const otherCookie = await loginAs(app, other);
    const memberCookie = await loginAs(app, member);
    const adminCookie = await loginAs(app, admin);
    const { body: mine } = await createToken(otherCookie, { kind: 'personal', name: 'Do outro' });

    const list = (cookie: string) =>
      app
        .inject({ method: 'GET', url: '/api/v1/api-tokens', headers: { cookie } })
        .then((r) => (r.json().items as { id: string }[]).map((i) => i.id));
    expect(await list(otherCookie)).toEqual([mine.id]);
    expect(await list(memberCookie)).not.toContain(mine.id);
    expect(await list(adminCookie)).toContain(mine.id);

    // Not theirs: 404, never 403, and the token keeps working.
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/api-tokens/${mine.id}`,
      headers: { cookie: memberCookie },
    });
    expect(del.statusCode).toBe(404);
    expect((await me(bearer(mine.token))).statusCode).toBe(200);

    // A member cannot create a token for someone else.
    const forOther = await createToken(memberCookie, {
      kind: 'personal',
      name: 'Para o outro',
      userId: other.id,
    });
    expect(forOther.res.statusCode).toBe(403);

    const adminDel = await app.inject({
      method: 'DELETE',
      url: `/api/v1/api-tokens/${mine.id}`,
      headers: { cookie: adminCookie },
    });
    expect(adminDel.statusCode).toBe(204);
    expect(await list(otherCookie)).toEqual([]);
  });

  test("another company's admin cannot see or delete the token (404)", async () => {
    const elsewhere = await seedCompany(db);
    const foreignCookie = await loginAs(app, elsewhere.admin);
    const cookie = await loginAs(app, member);
    const { body } = await createToken(cookie, { kind: 'personal', name: 'Daqui' });

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/api-tokens/${body.id}`,
      headers: { cookie: foreignCookie },
    });
    expect(del.statusCode).toBe(404);
    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/api-tokens',
      headers: { cookie: foreignCookie },
    });
    expect(list.body).not.toContain(body.id);

    // Nor create one for a user of the other company.
    const cross = await createToken(foreignCookie, {
      kind: 'personal',
      name: 'Cruzado',
      userId: member.id,
    });
    expect(cross.res.statusCode).toBe(404);
  });

  test('a Bearer header that does not authenticate is a 401 even beside a valid cookie', async () => {
    const cookie = await loginAs(app, member);
    const res = await me({ cookie, authorization: 'Bearer rrp_not-a-real-token' });
    expect(res.statusCode).toBe(401);
    expect((await me({ authorization: 'Basic abc' })).statusCode).toBe(401);
  });

  test('token routes need a login', async () => {
    for (const [method, url] of [
      ['GET', '/api/v1/api-tokens'],
      ['POST', '/api/v1/api-tokens'],
      ['DELETE', `/api/v1/api-tokens/${newId()}`],
    ] as const) {
      const res = await app.inject({ method, url, payload: method === 'POST' ? {} : undefined });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  test('createApiToken: the same rules without HTTP', async () => {
    const now = new Date();
    const created = await createApiToken(
      db,
      { actor: actorFor(member), now },
      { kind: 'personal', name: 'Direto', scopes: ['read:all'] },
    );
    expect(created.id).toMatch(ULID);
    expect(created.token).toMatch(/^rrp_/);
    expect((await me(bearer(created.token))).statusCode).toBe(200);

    await expect(
      createApiToken(
        db,
        { actor: actorFor(member), now },
        { kind: 'personal', name: 'x', scopes: [], explicitValue: 'a-long-enough-explicit-value' },
      ),
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
  });
});

// ---- Commands ---------------------------------------------------------------------------------

describe('users.create and companies.create', () => {
  test('users.create is admin-only, stores an argon2id hash and never puts it in the event', async () => {
    const input = {
      username: ` Nova.Pessoa-${newId()} `,
      email: `Nova.Pessoa-${newId()}@Example.com`,
      name: 'Nova Pessoa',
      role: 'manager',
      password: 'uma senha longa',
    };
    await expect(
      executeCommand(db, { actor: actorFor(member), now: new Date() }, createUser, input),
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });

    const { result } = await executeCommand(
      db,
      { actor: actorFor(admin), now: new Date() },
      createUser,
      input,
    );
    expect(result).toEqual({
      id: result.id,
      companyId: company.id,
      username: input.username.trim().toLowerCase(),
      email: input.email.toLowerCase(),
      name: 'Nova Pessoa',
      role: 'manager',
      profileId: expect.any(String),
      isActive: true,
      locale: 'pt-BR',
    });

    const [row] = await db.select().from(users).where(eq(users.id, result.id));
    expect(row!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(row!.passwordHash!, input.password)).toBe(true);

    const history = await eventsOf(result.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ type: 'user.created', entityType: 'user' });
    expect(history[0]!.payload).toEqual({
      after: {
        username: result.username,
        email: result.email,
        name: 'Nova Pessoa',
        role: 'manager',
        profileId: result.profileId,
        isActive: true,
        locale: 'pt-BR',
      },
    });

    // Same username again, in any letter case: conflict. Same email with another username too.
    await expect(
      executeCommand(db, { actor: actorFor(admin), now: new Date() }, createUser, {
        ...input,
        username: input.username.toUpperCase(),
        email: `outra-${newId()}@example.com`,
      }),
    ).rejects.toMatchObject({
      code: 'conflict',
      status: 409,
      message: 'A user with this username already exists',
    });
    await expect(
      executeCommand(db, { actor: actorFor(admin), now: new Date() }, createUser, {
        ...input,
        username: `outra-${newId()}`,
        email: input.email.toUpperCase(),
      }),
    ).rejects.toMatchObject({
      code: 'conflict',
      status: 409,
      message: 'A user with this email already exists',
    });

    // A short password is refused before anything is written.
    await expect(
      executeCommand(db, { actor: actorFor(admin), now: new Date() }, createUser, {
        ...input,
        username: `outra-${newId()}`,
        password: 'curta',
      }),
    ).rejects.toMatchObject({ code: 'validation' });
  });

  test('users.create needs a username; the email is optional, and a username is taken across companies', async () => {
    const create = (input: Record<string, unknown>, actor = actorFor(admin)) =>
      executeCommand(db, { actor, now: new Date() }, createUser, input as never);
    await expect(create({ name: 'Sem Usuário', role: 'member' })).rejects.toMatchObject({
      code: 'validation',
    });
    await expect(
      create({ username: 'tem espaço', name: 'X', role: 'member' }),
    ).rejects.toMatchObject({ code: 'validation' });

    const username = `sem-email-${newId().toLowerCase()}`;
    const { result } = await create({ username, name: 'Sem Email', role: 'member' });
    expect(result).toMatchObject({ username, email: null });

    const other = await seedCompany(db, { name: 'Outra Empresa' });
    await expect(
      create({ username, name: 'Outra Pessoa', role: 'member' }, actorFor(other.admin)),
    ).rejects.toMatchObject({ code: 'conflict', status: 409 });
  });

  test('companies.create runs only as the system and records company.created', async () => {
    const input = { name: 'Ação Digital', timezone: 'America/Sao_Paulo' };
    const id = newId();
    await expect(
      executeCommand(db, { actor: actorFor(admin), now: new Date() }, createCompany, input),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const { result } = await executeCommand(
      db,
      { actor: systemActor(id), now: new Date() },
      createCompany,
      input,
    );
    expect(result).toEqual({ id, ...input });

    const [event] = await db
      .select()
      .from(events)
      .where(and(eq(events.companyId, id), eq(events.type, 'company.created')));
    expect(event).toMatchObject({
      entityType: 'company',
      entityId: id,
      actorType: 'system',
      actorId: 'system',
      payload: { after: input },
    });

    await expect(
      executeCommand(db, { actor: systemActor(newId()), now: new Date() }, createCompany, {
        name: 'Fuso errado',
        timezone: 'Marte/Olympus',
      }),
    ).rejects.toMatchObject({ code: 'validation' });
  });
});

// ---- Error bodies -----------------------------------------------------------------------------

describe('error bodies', () => {
  test('an unknown route → 404 in the common shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'not_found', message: 'Not found' } });
  });

  test('a body that is not JSON → 400 validation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{"username": ',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation');
  });

  test('an unexpected error → 500 with a generic message, nothing leaked', async () => {
    const broken = await buildTestApp({ db });
    try {
      broken.app.get('/boom', async () => {
        throw new Error('secret detail: connection string mysql://root:pw@host');
      });
      const res = await broken.app.inject({ method: 'GET', url: '/boom' });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({
        error: { code: 'internal', message: 'Internal server error' },
      });
    } finally {
      await broken.close();
    }
  });
});
