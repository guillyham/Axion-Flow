// Account recovery and the life of a browser session: an administrator gives a person a temporary
// password or ends their sessions (Configurações › Usuários), a password set for someone ends every
// session opened with the old one, deactivating a person or changing their profile signs them out
// at once (live sockets included), and no session outlives its absolute lifetime however often it
// is used.
import { builtInProfileId, events } from '@rr/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_ABSOLUTE_TTL_MS } from '../auth/sessions.js';
import { executeCommand } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';
import { setPassword } from '../commands/users.js';
import { connect, listen, within } from '../realtime/live-test-client.js';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const TEMPORARY_PASSWORD = 'temporaria-forte-123';

let t: TestApp;
let admin: TestUser;
let member: TestUser;
let adminCookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin, member } = await seedCompany(t.db));
  adminCookie = await loginAs(t.app, admin);
});

afterAll(async () => {
  await t.close();
});

async function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  cookie: string,
  payload?: object,
) {
  return t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
}

async function isSignedIn(cookie: string): Promise<boolean> {
  const me = await call('GET', '/auth/me', cookie);
  return me.statusCode === 200;
}

describe('a password set for a person', () => {
  it('setting a new password for a person ends the sessions opened with the old one', async () => {
    const person = await createTestUser(t.db, admin);
    const oldCookie = await loginAs(t.app, person);
    await executeCommand(
      t.db,
      { actor: systemActor(person.companyId), now: new Date() },
      setPassword,
      { userId: person.id, password: 'uma-senha-nova-forte' },
    );
    expect(await isSignedIn(oldCookie)).toBe(false);
  });
});

describe('Redefinir senha: a temporary password from an administrator', () => {
  it('signs the person out everywhere and lets them in with the temporary password', async () => {
    const person = await createTestUser(t.db, admin);
    const firstCookie = await loginAs(t.app, person);
    const secondCookie = await loginAs(t.app, person);

    const reset = await call('POST', `/users/${person.id}/temporary-password`, adminCookie, {
      password: TEMPORARY_PASSWORD,
    });

    expect(reset.statusCode, reset.body).toBe(204);
    expect(await isSignedIn(firstCookie)).toBe(false);
    expect(await isSignedIn(secondCookie)).toBe(false);
    await expect(loginAs(t.app, person)).rejects.toThrow(/401/);
    const cookie = await loginAs(t.app, { ...person, password: TEMPORARY_PASSWORD });
    const me = await call('GET', '/auth/me', cookie);
    expect(me.json()).toMatchObject({ id: person.id, mustChangePassword: true });
  });

  it('records the reset as an event that holds neither the password nor its hash', async () => {
    const person = await createTestUser(t.db, admin);
    await call('POST', `/users/${person.id}/temporary-password`, adminCookie, {
      password: TEMPORARY_PASSWORD,
    });

    const [event] = await t.db
      .select()
      .from(events)
      .where(and(eq(events.entityId, person.id), eq(events.type, 'user.password_reset')));
    expect(event).toBeDefined();
    expect(JSON.stringify(event!.payload)).not.toContain(TEMPORARY_PASSWORD);
    expect(JSON.stringify(event!.payload)).not.toContain('argon2');
  });

  it('keeps the person on the password change until they choose a new password', async () => {
    const person = await createTestUser(t.db, admin);
    await call('POST', `/users/${person.id}/temporary-password`, adminCookie, {
      password: TEMPORARY_PASSWORD,
    });
    const cookie = await loginAs(t.app, { ...person, password: TEMPORARY_PASSWORD });

    const boards = await call('GET', '/boards', cookie);
    expect(boards.statusCode).toBe(403);
    expect(boards.json().error.code).toBe('password_change_required');

    const sameAgain = await call('POST', '/me/password', cookie, {
      currentPassword: TEMPORARY_PASSWORD,
      newPassword: TEMPORARY_PASSWORD,
    });
    expect(sameAgain.statusCode).toBe(422);
    expect(sameAgain.json().error.code).toBe('password_unchanged');

    const changed = await call('POST', '/me/password', cookie, {
      currentPassword: TEMPORARY_PASSWORD,
      newPassword: 'a-minha-senha-nova-1',
    });
    expect(changed.statusCode, changed.body).toBe(204);
    expect((await call('GET', '/auth/me', cookie)).json().mustChangePassword).toBe(false);
    expect((await call('GET', '/boards', cookie)).statusCode).toBe(200);
  });

  it('lets the person sign out while a password change is pending', async () => {
    const person = await createTestUser(t.db, admin);
    await call('POST', `/users/${person.id}/temporary-password`, adminCookie, {
      password: TEMPORARY_PASSWORD,
    });
    const cookie = await loginAs(t.app, { ...person, password: TEMPORARY_PASSWORD });

    expect((await call('POST', '/auth/logout', cookie)).statusCode).toBe(204);
    expect(await isSignedIn(cookie)).toBe(false);
  });

  it('is for administrators only, and only for people of their company', async () => {
    const person = await createTestUser(t.db, admin);
    const manager = await createTestUser(t.db, admin, { role: 'manager' });
    const managerCookie = await loginAs(t.app, manager);
    const { admin: otherAdmin } = await seedCompany(t.db, { name: 'Outra Empresa' });
    const otherAdminCookie = await loginAs(t.app, otherAdmin);
    const body = { password: TEMPORARY_PASSWORD };

    const byManager = await call(
      'POST',
      `/users/${person.id}/temporary-password`,
      managerCookie,
      body,
    );
    const byMember = await call(
      'POST',
      `/users/${person.id}/temporary-password`,
      await loginAs(t.app, member),
      body,
    );
    const byOtherCompany = await call(
      'POST',
      `/users/${person.id}/temporary-password`,
      otherAdminCookie,
      body,
    );

    expect(byManager.statusCode).toBe(403);
    expect(byMember.statusCode).toBe(403);
    expect(byOtherCompany.statusCode).toBe(404);
  });

  it('needs a browser session, not an API token', async () => {
    const person = await createTestUser(t.db, admin);
    const token = await call('POST', '/api-tokens', adminCookie, {
      kind: 'personal',
      name: 'Integração',
      scopes: ['read:all', 'write:all'],
    });
    expect(token.statusCode, token.body).toBe(201);

    const reset = await t.app.inject({
      method: 'POST',
      url: `/api/v1/users/${person.id}/temporary-password`,
      headers: { authorization: `Bearer ${token.json().token}` },
      payload: { password: TEMPORARY_PASSWORD },
    });

    expect(reset.statusCode).toBe(403);
    expect(reset.json().error.code).toBe('session_required');
  });
});

describe('Encerrar sessões', () => {
  it("ends every one of the person's sessions and leaves their password as it was", async () => {
    const person = await createTestUser(t.db, admin);
    const firstCookie = await loginAs(t.app, person);
    const secondCookie = await loginAs(t.app, person);

    const ended = await call('DELETE', `/users/${person.id}/sessions`, adminCookie);

    expect(ended.statusCode, ended.body).toBe(204);
    expect(await isSignedIn(firstCookie)).toBe(false);
    expect(await isSignedIn(secondCookie)).toBe(false);
    const again = await loginAs(t.app, person);
    expect((await call('GET', '/auth/me', again)).json().mustChangePassword).toBe(false);
  });

  it('is for administrators only', async () => {
    const person = await createTestUser(t.db, admin);
    const personCookie = await loginAs(t.app, person);
    const manager = await createTestUser(t.db, admin, { role: 'manager' });

    const byManager = await call(
      'DELETE',
      `/users/${person.id}/sessions`,
      await loginAs(t.app, manager),
    );

    expect(byManager.statusCode).toBe(403);
    expect(await isSignedIn(personCookie)).toBe(true);
  });
});

describe('deactivating a person, or changing their profile', () => {
  it('ends their sessions, so reactivating them does not bring an old session back', async () => {
    const person = await createTestUser(t.db, admin);
    const cookie = await loginAs(t.app, person);

    expect(
      (await call('PATCH', `/users/${person.id}`, adminCookie, { isActive: false })).statusCode,
    ).toBe(200);
    expect(
      (await call('PATCH', `/users/${person.id}`, adminCookie, { isActive: true })).statusCode,
    ).toBe(200);

    expect(await isSignedIn(cookie)).toBe(false);
  });

  it('signs the person out when their profile changes', async () => {
    const person = await createTestUser(t.db, admin);
    const cookie = await loginAs(t.app, person);
    const managerProfileId = await builtInProfileId(t.db, admin.companyId, 'manager');

    const bound = await call('PATCH', `/users/${person.id}`, adminCookie, {
      profileId: managerProfileId,
    });

    expect(bound.statusCode, bound.body).toBe(200);
    expect(await isSignedIn(cookie)).toBe(false);
  });
});

describe('live sockets of a person who is deactivated or moved to another profile', () => {
  let live: TestApp;
  let base: string;
  let liveAdmin: TestUser;
  let liveAdminCookie: string;

  beforeAll(async () => {
    // The relay's own check runs every 60 s by default: the sockets must close well before.
    live = await buildTestApp({ live: { pollMs: 20 } });
    base = await listen(live.app);
    ({ admin: liveAdmin } = await seedCompany(live.db));
    liveAdminCookie = await loginAs(live.app, liveAdmin);
  });

  afterAll(async () => {
    await live.close();
  });

  async function patchPerson(personId: string, changes: object) {
    const res = await live.app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${personId}`,
      headers: { cookie: liveAdminCookie },
      payload: changes,
    });
    expect(res.statusCode, res.body).toBe(200);
  }

  it('closes the socket of a deactivated person at once', async () => {
    const person = await createTestUser(live.db, liveAdmin);
    const socket = await connect(base, { cookie: await loginAs(live.app, person) });
    expect((await socket.subscribe('company')).op).toBe('subscribed');

    await patchPerson(person.id, { isActive: false });

    expect(await within(socket.closed, 3000, 'the socket to close')).toBe(4401);
  });

  it('closes the socket of a person whose profile changed at once', async () => {
    const person = await createTestUser(live.db, liveAdmin);
    const socket = await connect(base, { cookie: await loginAs(live.app, person) });
    expect((await socket.subscribe('company')).op).toBe('subscribed');
    const managerProfileId = await builtInProfileId(live.db, liveAdmin.companyId, 'manager');

    await patchPerson(person.id, { profileId: managerProfileId });

    expect(await within(socket.closed, 3000, 'the socket to close')).toBe(4401);
  });
});

describe('the absolute lifetime of a session', () => {
  it('ends a session at its absolute lifetime even when it is used every day', async () => {
    const person = await createTestUser(t.db, admin);
    const cookie = await loginAs(t.app, person);
    try {
      let elapsedMs = 0;
      // Used often enough that the sliding window alone would keep it open for ever.
      while (elapsedMs + 10 * DAY_MS < SESSION_ABSOLUTE_TTL_MS) {
        t.clock.advance(10 * DAY_MS);
        elapsedMs += 10 * DAY_MS;
        expect(await isSignedIn(cookie)).toBe(true);
      }
      t.clock.advance(SESSION_ABSOLUTE_TTL_MS - elapsedMs);
      expect(await isSignedIn(cookie)).toBe(false);
    } finally {
      t.clock.reset();
    }
  });

  it('lasts 90 days', () => {
    expect(SESSION_ABSOLUTE_TTL_MS).toBe(90 * DAY_MS);
  });
});
