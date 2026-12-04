// Each profile owns one private, stable API pair, including simultaneous first visits.
import { events, userApiCredentials } from '@rr/db';
import { eq } from 'drizzle-orm';
import * as credentialSecrets from '../auth/profile-credentials.js';
import { hashToken } from '../auth/secrets.js';
import { executeCommand } from '../commands/bus.js';
import { updateUser } from '../commands/user-edit.js';
import { as } from '../test/helpers.js';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

let t: TestApp;
let people: Awaited<ReturnType<typeof seedCompany>>;
let memberCookie: string;
let adminCookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  people = await seedCompany(t.db);
  memberCookie = await loginAs(t.app, people.member);
  adminCookie = await loginAs(t.app, people.admin);
});
afterAll(async () => t.close());

function credentials(cookie?: string, payload: object = {}) {
  return t.app.inject({
    method: 'POST',
    url: '/api/v1/me/api-credentials',
    headers: cookie ? { cookie } : {},
    payload,
  });
}

test('a profile gets a random pair once, and another profile gets different values', async () => {
  const reply = await credentials(memberCookie);
  expect(reply.statusCode).toBe(200);
  expect(reply.headers['cache-control']).toBe('no-store');
  const pair = reply.json();
  expect(pair).toEqual({
    appKey: expect.stringMatching(/^[a-f0-9]{32}$/),
    userToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
  });
  expect((await credentials(memberCookie)).json()).toEqual(pair);
  const other = (await credentials(adminCookie)).json();
  expect(other.appKey).not.toBe(pair.appKey);
  expect(other.userToken).not.toBe(pair.userToken);
  const history = await t.db.select().from(events).where(eq(events.entityId, people.member.id));
  const issued = history.filter((event) => event.type === 'user.api_credentials_created');
  expect(issued).toHaveLength(1);
  expect(issued[0]!.payload).toEqual({});
  expect(JSON.stringify(history)).not.toContain(pair.appKey);
  expect(JSON.stringify(history)).not.toContain(pair.userToken);
});

test('regeneration replaces both credentials atomically and the old pair stops authenticating', async () => {
  const user = await createTestUser(t.db, people.admin);
  const cookie = await loginAs(t.app, user);
  const old = (await credentials(cookie)).json();
  const reply = await t.app.inject({
    method: 'POST',
    url: '/api/v1/me/api-credentials/regenerate',
    headers: { cookie },
    payload: {},
  });
  expect(reply.statusCode).toBe(200);
  expect(reply.headers['cache-control']).toBe('no-store');
  const fresh = reply.json();
  expect(fresh.appKey).not.toBe(old.appKey);
  expect(fresh.userToken).not.toBe(old.userToken);
  expect((await credentials(cookie)).json()).toEqual(fresh);
  const authenticate = (pair: { appKey: string; userToken: string }) =>
    t.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { 'app-key': pair.appKey, 'user-token': pair.userToken },
    });
  expect((await authenticate(old)).statusCode).toBe(401);
  expect((await authenticate(fresh)).statusCode).toBe(200);
  expect((await authenticate({ appKey: old.appKey, userToken: fresh.userToken })).statusCode).toBe(
    401,
  );
  const rows = await t.db
    .select()
    .from(userApiCredentials)
    .where(eq(userApiCredentials.userId, user.id));
  expect(rows).toHaveLength(1);
  const history = await t.db.select().from(events).where(eq(events.entityId, user.id));
  expect(history.filter((event) => event.type === 'user.api_credentials_regenerated')).toHaveLength(
    1,
  );
  for (const secret of [old.appKey, old.userToken, fresh.appKey, fresh.userToken])
    expect(JSON.stringify(history)).not.toContain(secret);
});

test('regeneration is session-only and refuses a target user or chosen credentials', async () => {
  const rotate = (headers: Record<string, string> = {}, payload = {}) =>
    t.app.inject({
      method: 'POST',
      url: '/api/v1/me/api-credentials/regenerate',
      headers,
      payload,
    });
  expect((await rotate()).statusCode).toBe(401);
  expect((await rotate({ cookie: memberCookie }, { userId: people.admin.id })).statusCode).toBe(
    400,
  );
  const pair = (await credentials(memberCookie)).json();
  expect((await rotate({ 'app-key': pair.appKey, 'user-token': pair.userToken })).statusCode).toBe(
    403,
  );
});

test.each(['appKey', 'userToken'] as const)(
  'rotation retries a %s collision without losing the current pair',
  async (field) => {
    const user = await createTestUser(t.db, people.admin);
    const cookie = await loginAs(t.app, user);
    const current = (await credentials(cookie)).json();
    const other = (await credentials(memberCookie)).json();
    for (const collision of [current, other]) {
      const original = credentialSecrets.newProfileApiCredentials;
      const generate = vi
        .spyOn(credentialSecrets, 'newProfileApiCredentials')
        .mockReturnValueOnce({ ...original(), [field]: collision[field] })
        .mockImplementation(original);
      try {
        const rotated = await t.app.inject({
          method: 'POST',
          url: '/api/v1/me/api-credentials/regenerate',
          headers: { cookie },
          payload: {},
        });
        expect(rotated.statusCode).toBe(200);
        expect(rotated.json()[field]).not.toBe(collision[field]);
        expect(generate).toHaveBeenCalledTimes(2);
      } finally {
        generate.mockRestore();
      }
    }
  },
);

test('simultaneous regenerations keep one current pair and invalidate earlier responses', async () => {
  const user = await createTestUser(t.db, people.admin);
  const cookie = await loginAs(t.app, user);
  await credentials(cookie);
  const replies = await Promise.all(
    Array.from({ length: 3 }, () =>
      t.app.inject({
        method: 'POST',
        url: '/api/v1/me/api-credentials/regenerate',
        headers: { cookie },
        payload: {},
      }),
    ),
  );
  expect(replies.map((reply) => reply.statusCode)).toEqual([200, 200, 200]);
  const statuses = await Promise.all(
    replies.map((reply) =>
      t.app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { 'app-key': reply.json().appKey, 'user-token': reply.json().userToken },
      }),
    ),
  );
  expect(statuses.filter((reply) => reply.statusCode === 200)).toHaveLength(1);
  expect(
    await t.db.select().from(userApiCredentials).where(eq(userApiCredentials.userId, user.id)),
  ).toHaveLength(1);
});

test('simultaneous first visits return the same pair and create one event', async () => {
  const user = await createTestUser(t.db, people.admin);
  const cookie = await loginAs(t.app, user);
  const replies = await Promise.all(Array.from({ length: 8 }, () => credentials(cookie)));
  expect(replies.map((reply) => reply.statusCode)).toEqual(Array(8).fill(200));
  expect(new Set(replies.map((reply) => reply.body)).size).toBe(1);
  const history = await t.db.select().from(events).where(eq(events.entityId, user.id));
  expect(history.filter((event) => event.type === 'user.api_credentials_created')).toHaveLength(1);
});

test('credentials require a session and cannot target or replace another user', async () => {
  expect((await credentials()).statusCode).toBe(401);
  expect((await credentials(memberCookie, { userId: people.admin.id })).statusCode).toBe(400);
  expect(
    (await credentials(memberCookie, { appKey: 'chosen', userToken: 'chosen' })).statusCode,
  ).toBe(400);
});

test('a missing encryption key leaves no credentials behind and does not block the profile', async () => {
  const user = await createTestUser(t.db, people.admin);
  const server = await buildTestApp({ db: t.db, secretsKey: null });
  try {
    const cookie = await loginAs(server.app, user);
    const reply = await server.app.inject({
      method: 'POST',
      url: '/api/v1/me/api-credentials',
      headers: { cookie },
      payload: {},
    });
    expect(reply.statusCode).toBe(503);
    expect(reply.json().error.code).toBe('secrets_key_missing');
    expect(
      await t.db.select().from(userApiCredentials).where(eq(userApiCredentials.userId, user.id)),
    ).toEqual([]);
    const profile = await server.app.inject({
      method: 'GET',
      url: '/api/v1/me/profile',
      headers: { cookie },
    });
    expect(profile.statusCode).toBe(200);
  } finally {
    await server.close();
  }
});

test('colleagues and public profile fields never include the private pair', async () => {
  const pair = (await credentials(memberCookie)).json();
  for (const url of ['/api/v1/users', '/api/v1/me/profile']) {
    const reply = await t.app.inject({ method: 'GET', url, headers: { cookie: adminCookie } });
    expect(reply.statusCode).toBe(200);
    expect(reply.body).not.toContain(pair.appKey);
    expect(reply.body).not.toContain(pair.userToken);
  }
});

test('the database rejects duplicate keys, tokens and a second pair for one user', async () => {
  const pair = (await credentials(memberCookie)).json();
  const [saved] = await t.db
    .select()
    .from(userApiCredentials)
    .where(eq(userApiCredentials.userId, people.member.id));
  expect(saved!.userTokenHash).toBe(hashToken(pair.userToken));
  expect(saved!.userTokenEncrypted).not.toContain(pair.userToken);
  const other = await createTestUser(t.db, people.admin);
  await expect(
    t.db
      .insert(userApiCredentials)
      .values({ ...saved!, userId: other.id, userTokenHash: 'a'.repeat(64) }),
  ).rejects.toThrow();
  await expect(
    t.db.insert(userApiCredentials).values({ ...saved!, userId: other.id, appKey: 'a'.repeat(32) }),
  ).rejects.toThrow();
  await expect(
    t.db
      .insert(userApiCredentials)
      .values({ ...saved!, appKey: 'b'.repeat(32), userTokenHash: 'b'.repeat(64) }),
  ).rejects.toThrow();
});

test.each(['appKey', 'userToken'] as const)(
  'a generated %s collision is retried with a fresh pair',
  async (field) => {
    const existing = (await credentials(memberCookie)).json();
    const user = await createTestUser(t.db, people.admin);
    const cookie = await loginAs(t.app, user);
    const original = credentialSecrets.newProfileApiCredentials;
    const generate = vi
      .spyOn(credentialSecrets, 'newProfileApiCredentials')
      .mockReturnValueOnce({ ...original(), [field]: existing[field] })
      .mockImplementation(original);
    try {
      const reply = await credentials(cookie);
      expect(reply.statusCode).toBe(200);
      expect(reply.json().appKey).not.toBe(existing.appKey);
      expect(reply.json().userToken).not.toBe(existing.userToken);
      expect(generate).toHaveBeenCalledTimes(2);
    } finally {
      generate.mockRestore();
    }
  },
);

test('deactivation stops the pair on the next request', async () => {
  const user = await createTestUser(t.db, people.admin);
  const pair = (await credentials(await loginAs(t.app, user))).json();
  await executeCommand(t.db, as(people.admin), updateUser, {
    id: user.id,
    changes: { isActive: false },
  });
  const reply = await t.app.inject({
    method: 'GET',
    url: '/api/v1/auth/me',
    headers: { 'app-key': pair.appKey, 'user-token': pair.userToken },
  });
  expect(reply.statusCode).toBe(401);
});

test('the pair authenticates its owner, but mixed, incomplete and invalid pairs never fall back to a cookie', async () => {
  const pair = (await credentials(memberCookie)).json();
  const other = (await credentials(adminCookie)).json();
  const me = (headers: Record<string, string>) =>
    t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers });
  const valid = await me({ 'app-key': pair.appKey, 'user-token': pair.userToken });
  expect(valid.statusCode).toBe(200);
  expect(valid.json().id).toBe(people.member.id);
  const invalidPairs: Record<string, string>[] = [
    { 'app-key': pair.appKey, 'user-token': other.userToken },
    { 'app-key': pair.appKey },
    { 'user-token': pair.userToken },
    { 'app-key': pair.appKey, 'user-token': pair.userToken.toUpperCase() },
  ];
  for (const headers of invalidPairs) {
    expect((await me({ ...headers, cookie: adminCookie })).statusCode).toBe(401);
  }
  const noReveal = await t.app.inject({
    method: 'POST',
    url: '/api/v1/me/api-credentials',
    headers: { 'app-key': pair.appKey, 'user-token': pair.userToken },
    payload: {},
  });
  expect(noReveal.statusCode).toBe(403);
});
