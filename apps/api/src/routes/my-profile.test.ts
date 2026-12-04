// Meu perfil through the API: each person reads and edits only their own profile, the fields are
// checked, the photo is an image shown to colleagues, and a new password needs the current one.
import { events, type Db } from '@rr/db';
import { and, eq } from 'drizzle-orm';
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
let member: TestUser;
let outsider: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'outsider', string>;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  ({ admin: outsider } = await seedCompany(db, { name: 'Outra Empresa' }));
  cookies.admin = await loginAs(app, admin);
  cookies.member = await loginAs(app, member);
  cookies.outsider = await loginAs(app, outsider);
});

afterAll(async () => {
  await t.close();
});

type Reply = { status: number; body: any; headers: Record<string, unknown>; raw: Buffer };

async function call(
  cookie: string | null,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: cookie === null ? {} : { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  const isJson = String(res.headers['content-type'] ?? '').includes('json');
  return {
    status: res.statusCode,
    body: isJson && res.body !== '' ? res.json() : null,
    headers: res.headers,
    raw: res.rawPayload,
  };
}

// The first bytes of each kind of image, enough for the server to tell what the file is.
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const GIF89A = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(64, 3)]);
const GIF87A = Buffer.concat([Buffer.from('GIF87a', 'ascii'), Buffer.alloc(64, 4)]);

async function uploadPhoto(
  cookie: string,
  data: Buffer,
  fileName = 'foto.png',
  type = 'image/png',
): Promise<Reply> {
  const body = new FormData();
  body.append('file', new Blob([data], { type }), fileName);
  const request = new Request('http://localhost/', { method: 'POST', body });
  const res = await app.inject({
    method: 'PUT',
    url: '/api/v1/me/photo',
    headers: { cookie, 'content-type': request.headers.get('content-type')! },
    payload: Buffer.from(await request.arrayBuffer()),
  });
  return { status: res.statusCode, body: res.json(), headers: res.headers, raw: res.rawPayload };
}

/** A fresh member of the first company, logged in, for tests that change who they are. */
async function newMember(): Promise<{ user: TestUser; cookie: string }> {
  const user = await createTestUser(db, admin, { role: 'member', name: 'Nova Pessoa' });
  return { user, cookie: await loginAs(app, user) };
}

describe('GET /me/profile', () => {
  test('shows the person their own profile, empty fields as null and the company time zone', async () => {
    const reply = await call(cookies.member, 'GET', '/me/profile');

    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({
      id: member.id,
      username: member.username,
      name: member.name,
      email: member.email,
      locale: 'pt-BR',
      companyTimeZone: 'America/Sao_Paulo',
      timeZone: null,
      photoUrl: null,
    });
  });

  test('needs a login', async () => {
    const reply = await call(null, 'GET', '/me/profile');

    expect(reply.status).toBe(401);
  });
});

describe('PATCH /me/profile', () => {
  test('saves every field and records one user.updated with what changed', async () => {
    const { user, cookie } = await newMember();

    const reply = await call(cookie, 'PATCH', '/me/profile', {
      name: 'Felipe Testador',
      email: 'Felipe@Example.com',
      timeZone: 'America/Recife',
      locale: 'pt-BR',
    });

    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      name: 'Felipe Testador',
      email: 'felipe@example.com',
      timeZone: 'America/Recife',
    });
    expect((await call(cookie, 'GET', '/me/profile')).body).toEqual(reply.body);
    const written = await db
      .select({ type: events.type, payload: events.payload })
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.updated')));
    expect(written).toHaveLength(1);
    expect(written[0]!.payload).toMatchObject({
      before: { name: 'Nova Pessoa', timeZone: null },
      after: { name: 'Felipe Testador', timeZone: 'America/Recife' },
    });
  });

  test('an empty email or a null time zone clears the field', async () => {
    const { cookie } = await newMember();
    await call(cookie, 'PATCH', '/me/profile', { timeZone: 'Europe/Lisbon' });

    const reply = await call(cookie, 'PATCH', '/me/profile', { email: '', timeZone: null });

    expect(reply.body).toMatchObject({ email: null, timeZone: null });
  });

  test('sending the same values writes no event', async () => {
    const { user, cookie } = await newMember();

    await call(cookie, 'PATCH', '/me/profile', { name: 'Nova Pessoa' });

    const written = await db.select().from(events).where(eq(events.entityId, user.id));
    expect(written.map((event) => event.type)).toEqual(['user.created']);
  });

  test.each([
    ['an unknown time zone', { timeZone: 'Mars/Olympus' }],
    ['a language the app does not speak', { locale: 'en-US' }],
    // Meu perfil had these four until migration 0038 ("all these are useless", 2026-11-29).
    ['a job title', { jobTitle: 'Analista de Testes' }],
    ['a phone number', { phoneNumber: '(11) 98765-4321' }],
    ['a birth date', { birthDate: '1990-03-25' }],
    ['the month joined', { worksHereSince: '2021-07' }],
    ['an empty name', { name: '   ' }],
    ['a malformed email', { email: 'not-an-email' }],
    ['nothing to change', {}],
    ['a field that is not on the profile', { role: 'admin' }],
    ['someone else to change', { id: 'someone-else' }],
  ])('refuses %s with 400', async (_case, body) => {
    const reply = await call(cookies.member, 'PATCH', '/me/profile', body);

    expect(reply.status).toBe(400);
  });

  test('an email another person of the company has → 409 naming the field', async () => {
    const reply = await call(cookies.member, 'PATCH', '/me/profile', { email: admin.email });

    expect(reply.status).toBe(409);
    expect(reply.body.error.details).toEqual({ field: 'email' });
  });

  test("changes only the caller's own row", async () => {
    const before = await call(cookies.admin, 'GET', '/me/profile');

    await call(cookies.member, 'PATCH', '/me/profile', { timeZone: 'America/Manaus' });

    expect((await call(cookies.admin, 'GET', '/me/profile')).body).toEqual(before.body);
  });
});

describe('the photo', () => {
  test('an upload shows in the profile, in the user list and in /auth/me', async () => {
    const { user, cookie } = await newMember();

    const reply = await uploadPhoto(cookie, PNG);

    expect(reply.status).toBe(200);
    expect(reply.body.photoUrl).toMatch(new RegExp(`^/api/v1/users/${user.id}/photo\\?v=`));
    const me = await call(cookie, 'GET', '/auth/me');
    expect(me.body.photoUrl).toBe(reply.body.photoUrl);
    const list = await call(cookies.admin, 'GET', '/users?limit=100');
    const listed = list.body.items.find((person: { id: string }) => person.id === user.id);
    expect(listed.photoUrl).toBe(reply.body.photoUrl);
  });

  test('colleagues get the image with its type; another company gets 404', async () => {
    const { cookie } = await newMember();
    const { body } = await uploadPhoto(cookie, JPEG, 'eu.jpg', 'image/jpeg');

    const seen = await call(cookies.admin, 'GET', body.photoUrl.replace('/api/v1', ''));
    const hidden = await call(cookies.outsider, 'GET', body.photoUrl.replace('/api/v1', ''));

    expect(seen.status).toBe(200);
    expect(seen.headers['content-type']).toBe('image/jpeg');
    expect(seen.headers['x-content-type-options']).toBe('nosniff');
    expect(seen.raw.equals(JPEG)).toBe(true);
    expect(hidden.status).toBe(404);
  });

  // Owner request, 2026-12-03: GIFs too, animated ones included.
  test.each([
    ['GIF89a', GIF89A],
    ['GIF87a', GIF87A],
  ])('a %s photo is accepted and shown as image/gif', async (_version, gif) => {
    const { cookie } = await newMember();

    const reply = await uploadPhoto(cookie, gif, 'eu.gif', 'image/gif');
    const seen = await call(cookies.admin, 'GET', reply.body.photoUrl.replace('/api/v1', ''));

    expect(reply.status).toBe(200);
    expect(seen.headers['content-type']).toBe('image/gif');
    expect(seen.raw.equals(gif)).toBe(true);
  });

  test('the type comes from the bytes, not from what the browser says', async () => {
    const { cookie } = await newMember();

    const reply = await uploadPhoto(cookie, Buffer.from('<svg onload="alert(1)"/>'), 'x.png');

    expect(reply.status).toBe(422);
    expect(reply.body.error.code).toBe('not_an_image');
  });

  test('a new photo replaces the old one and records user.photo_changed', async () => {
    const { user, cookie } = await newMember();
    const first = await uploadPhoto(cookie, PNG);

    const second = await uploadPhoto(cookie, JPEG, 'b.jpg', 'image/jpeg');

    expect(second.body.photoUrl).not.toBe(first.body.photoUrl);
    const changes = await db
      .select({ payload: events.payload })
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.photo_changed')));
    expect(changes).toHaveLength(2);
    expect((changes[1]!.payload as any).before.fileKey).toBe(
      (changes[0]!.payload as any).after.fileKey,
    );
  });

  test('DELETE /me/photo takes it off: back to initials', async () => {
    const { cookie } = await newMember();
    const { body } = await uploadPhoto(cookie, PNG);

    const reply = await call(cookie, 'DELETE', '/me/photo');

    expect(reply.status).toBe(200);
    expect(reply.body.photoUrl).toBeNull();
    expect((await call(cookies.admin, 'GET', body.photoUrl.replace('/api/v1', ''))).status).toBe(
      404,
    );
  });
});

describe('POST /me/password', () => {
  test('with the right current password the new one logs in and the old one no longer does', async () => {
    const { user, cookie } = await newMember();

    const reply = await call(cookie, 'POST', '/me/password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'uma-senha-nova-123',
    });

    expect(reply.status).toBe(204);
    await expect(loginAs(app, { ...user, password: TEST_PASSWORD })).rejects.toThrow();
    expect(await loginAs(app, { ...user, password: 'uma-senha-nova-123' })).toBeTruthy();
    const written = await db
      .select({ payload: events.payload })
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.password_changed')));
    expect(written).toEqual([{ payload: {} }]);
  });

  test('a wrong current password → 422 wrong_current_password, and nothing changes', async () => {
    const { user, cookie } = await newMember();

    const reply = await call(cookie, 'POST', '/me/password', {
      currentPassword: 'not-my-password',
      newPassword: 'uma-senha-nova-123',
    });

    expect(reply.status).toBe(422);
    expect(reply.body.error.code).toBe('wrong_current_password');
    expect(await loginAs(app, user)).toBeTruthy();
  });

  test('a new password shorter than 8 characters → 400', async () => {
    const reply = await call(cookies.member, 'POST', '/me/password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'curta',
    });

    expect(reply.status).toBe(400);
  });

  test('other sessions of the person end; the one that changed it stays', async () => {
    const { user, cookie } = await newMember();
    const otherDevice = await loginAs(app, user);

    await call(cookie, 'POST', '/me/password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'uma-senha-nova-123',
    });

    expect((await call(cookie, 'GET', '/auth/me')).status).toBe(200);
    expect((await call(otherDevice, 'GET', '/auth/me')).status).toBe(401);
  });
});

describe('PATCH /users/:id (Configurações › Usuários)', () => {
  test('an admin edits the profile fields of a colleague', async () => {
    const { user } = await newMember();

    const reply = await call(cookies.admin, 'PATCH', `/users/${user.id}`, {
      timeZone: 'America/Recife',
    });

    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ timeZone: 'America/Recife' });
  });

  // Meu perfil had these four until migration 0038.
  test.each([
    ['a job title', { jobTitle: 'Designer' }],
    ['a phone number', { phoneNumber: '(11) 98765-4321' }],
    ['a birth date', { birthDate: '1990-03-25' }],
    ['the month joined', { worksHereSince: '2021-07' }],
  ])('refuses %s with 400', async (_case, body) => {
    const reply = await call(cookies.admin, 'PATCH', `/users/${member.id}`, body);

    expect(reply.status).toBe(400);
  });

  test('a member without people.edit cannot edit a colleague', async () => {
    const reply = await call(cookies.member, 'PATCH', `/users/${admin.id}`, {
      timeZone: 'America/Recife',
    });

    expect(reply.status).toBe(403);
  });
});
