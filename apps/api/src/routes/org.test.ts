import { clients, events, projects, teamMembers, teams, users, type Db } from '@rr/db';
import { newId, type StoredEvent } from '@rr/shared';
import { asc, count, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let manager: TestUser;
let member: TestUser;
let guest: TestUser;
let otherAdmin: TestUser;
/** `cookie` header values. */
const cookies = {} as Record<'admin' | 'manager' | 'member' | 'guest' | 'otherAdmin', string>;
type Who = keyof typeof cookies;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  ({ admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' }));
  for (const [who, user] of Object.entries({ admin, manager, member, guest, otherAdmin })) {
    cookies[who as Who] = await loginAs(app, user);
  }
});

afterAll(async () => {
  await t.close();
});

type Reply = { status: number; body: any };

async function call(
  who: Who | { bearer: string } | null,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const headers: Record<string, string> =
    who === null
      ? {}
      : typeof who === 'string'
        ? { cookie: cookies[who] }
        : { authorization: `Bearer ${who.bearer}` };
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers,
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function eventCount(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(events);
  return row!.n;
}

/** Runs `fn` and checks how many events it added to the history. */
async function writing<T>(howMany: number, fn: () => Promise<T>): Promise<T> {
  const before = await eventCount();
  const result = await fn();
  expect((await eventCount()) - before).toBe(howMany);
  return result;
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

/** Every item of a list, read page by page. */
async function listAll(who: Who | { bearer: string }, path: string, limit = 100): Promise<any[]> {
  const items: any[] = [];
  let cursor: string | null = null;
  do {
    const sep = path.includes('?') ? '&' : '?';
    const query: string = `${sep}limit=${limit}` + (cursor ? `&cursor=${cursor}` : '');
    const { status, body } = await call(who, 'GET', path + query);
    expect(status).toBe(200);
    expect(body.items.length).toBeLessThanOrEqual(limit);
    items.push(...body.items);
    cursor = body.nextCursor;
  } while (cursor);
  return items;
}

async function newClient(name: string, who: Who = 'manager'): Promise<any> {
  const { status, body } = await call(who, 'POST', '/clients', { name });
  expect(status).toBe(201);
  return body;
}

async function serviceToken(scopes: string[]): Promise<string> {
  const { status, body } = await call('admin', 'POST', '/api-tokens', {
    kind: 'service',
    name: 'Integração',
    scopes,
  });
  expect(status).toBe(201);
  return body.token;
}

describe('login is required', () => {
  test.each([
    ['GET', '/users'],
    ['POST', '/users'],
    ['GET', '/teams'],
    ['POST', '/teams'],
    ['POST', `/teams/${newId()}/members`],
    ['GET', '/clients'],
    ['POST', '/clients'],
    ['PATCH', `/clients/${newId()}`],
    ['GET', '/projects'],
    ['POST', '/projects'],
    ['PATCH', `/projects/${newId()}`],
  ] as const)('%s %s without credentials → 401, even with a bad body', async (method, path) => {
    const { status, body } = await call(null, method, path, method === 'GET' ? undefined : {});
    expect(status).toBe(401);
    expect(body.error.code).toBe('unauthenticated');
  });
});

describe('users', () => {
  test('an admin creates a user; it shows in the list; one user.created event', async () => {
    const username = `nova-${newId().toLowerCase()}`;
    const email = `${username}@example.com`;
    const { status, body } = await writing(1, () =>
      call('admin', 'POST', '/users', {
        username: `  ${username.toUpperCase()} `,
        email: `  ${email.toUpperCase()} `,
        name: 'João Ação 🚀',
        role: 'member',
        password: 'uma-senha-longa-1',
      }),
    );
    expect(status).toBe(201);
    expect(body).toEqual({
      id: expect.stringMatching(ULID),
      username,
      email,
      name: 'João Ação 🚀',
      role: 'member',
      profileId: expect.stringMatching(ULID),
      isActive: true,
      isSetupAccount: false,
      locale: 'pt-BR',
      timeZone: null,
      photoUrl: null,
      createdAt: t.clock.now().toISOString(),
      updatedAt: t.clock.now().toISOString(),
    });

    const listed = (await listAll('member', '/users')).find((u) => u.id === body.id);
    expect(listed).toEqual(body);

    const history = await eventsOf(body.id);
    expect(history.map((e) => e.type)).toEqual(['user.created']);
    expect(history[0]!.payload).toEqual({
      after: {
        username,
        email,
        name: 'João Ação 🚀',
        role: 'member',
        profileId: body.profileId,
        isActive: true,
        locale: 'pt-BR',
      },
    });
    // The new user can log in with the username and the password given.
    await expect(loginAs(app, { username, password: 'uma-senha-longa-1' })).resolves.toMatch(/=/);
  });

  test('an admin creates a user without an email', async () => {
    const username = `sem-email-${newId().toLowerCase()}`;
    const { status, body } = await writing(1, () =>
      call('admin', 'POST', '/users', {
        username,
        name: 'Sem Email',
        role: 'member',
        password: 'senha-inicial-123',
      }),
    );
    expect(status).toBe(201);
    expect(body).toMatchObject({ username, email: null });
  });

  test.each(['manager', 'member', 'guest'] as const)(
    '%s POST /users → 403, nothing written',
    async (who) => {
      const { status, body } = await writing(0, () =>
        call(who, 'POST', '/users', {
          username: `x-${newId().toLowerCase()}`,
          name: 'Não entra',
          role: 'member',
          password: 'senha-inicial-123',
        }),
      );
      expect(status).toBe(403);
      expect(body.error.code).toBe('forbidden');
    },
  );

  test('a taken username or email → 409; a bad body → 400', async () => {
    const takenUsername = await writing(0, () =>
      call('admin', 'POST', '/users', {
        username: member.username,
        name: 'Cópia',
        role: 'member',
        password: 'senha-inicial-123',
      }),
    );
    expect(takenUsername.status).toBe(409);
    const takenEmail = await writing(0, () =>
      call('admin', 'POST', '/users', {
        username: `copia-${newId().toLowerCase()}`,
        email: member.email,
        name: 'Cópia',
        role: 'member',
        password: 'senha-inicial-123',
      }),
    );
    expect(takenEmail.status).toBe(409);
    for (const payload of [
      { name: 'X', role: 'member', password: 'senha-inicial-123' },
      { username: 'com espaço', name: 'X', role: 'member', password: 'senha-inicial-123' },
      { username: 'ana@example.com', name: 'X', role: 'member', password: 'senha-inicial-123' },
      {
        username: 'novo',
        email: 'sem-arroba',
        name: 'X',
        role: 'member',
        password: 'senha-inicial-123',
      },
      { username: 'novo', name: 'X', role: 'dono', password: 'senha-inicial-123' },
      { username: 'novo', name: 'X', role: 'member', passwordHash: 'x' },
      { username: 'novo', name: 'X', role: 'member' },
    ]) {
      const bad = await writing(0, () => call('admin', 'POST', '/users', payload));
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('validation');
    }
  });

  test('the list has the whole company and nobody else, by name, and never a password', async () => {
    const items = await listAll('member', '/users');
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.companyId, admin.companyId));
    expect(items.map((u) => u.id).sort()).toEqual(rows.map((r) => r.id).sort());
    expect(items.map((u) => u.id)).not.toContain(otherAdmin.id);
    for (const user of items) {
      expect(Object.keys(user).sort()).toEqual(
        [
          'createdAt',
          'email',
          'id',
          'isActive',
          'isSetupAccount',
          'locale',
          'name',
          'photoUrl',
          'profileId',
          'role',
          'timeZone',
          'updatedAt',
          'username',
        ].sort(),
      );
    }
    const names = items.map((u) => u.name.toLowerCase());
    expect(names).toEqual(
      [...names].sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })),
    );

    // Page by page: the same people, each exactly once.
    const paged = await listAll('member', '/users', 2);
    expect(paged.map((u) => u.id)).toEqual(items.map((u) => u.id));
  });

  test('a guest sees only itself', async () => {
    const items = await listAll('guest', '/users');
    expect(items.map((u) => u.id)).toEqual([guest.id]);
  });

  test('limit out of range → 400', async () => {
    for (const query of ['?limit=0', '?limit=101', '?cursor=%%%']) {
      const { status, body } = await call('admin', 'GET', `/users${query}`);
      expect(status).toBe(400);
      expect(body.error.code).toBe('validation');
    }
  });
});

describe('teams', () => {
  test('create, list and add a member; one event per write', async () => {
    const created = await writing(1, () =>
      call('manager', 'POST', '/teams', { name: ' Criação ' }),
    );
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      id: expect.stringMatching(ULID),
      name: 'Criação',
      isArchived: false,
      isLocked: false,
      members: [],
      createdAt: t.clock.now().toISOString(),
      updatedAt: t.clock.now().toISOString(),
    });
    const teamId: string = created.body.id;

    const added = await writing(1, () =>
      call('manager', 'POST', `/teams/${teamId}/members`, { userId: member.id, isManager: true }),
    );
    expect(added.status).toBe(201);
    expect(added.body).toEqual({ teamId, userId: member.id, isManager: true });
    // `isManager` left out means false.
    const second = await writing(1, () =>
      call('admin', 'POST', `/teams/${teamId}/members`, { userId: guest.id }),
    );
    expect(second.body).toEqual({ teamId, userId: guest.id, isManager: false });

    const listed = (await listAll('member', '/teams')).find((team) => team.id === teamId);
    expect(listed.name).toBe('Criação');
    expect(listed.members).toHaveLength(2);
    expect(listed.members).toEqual(
      expect.arrayContaining([
        { userId: member.id, isManager: true },
        { userId: guest.id, isManager: false },
      ]),
    );

    const history = await eventsOf(teamId);
    expect(history.map((e) => [e.type, e.entityType, e.payload])).toEqual([
      ['team.created', 'team', { after: { name: 'Criação', isArchived: false } }],
      ['team.member_added', 'team', { after: { userId: member.id, isManager: true } }],
      ['team.member_added', 'team', { after: { userId: guest.id, isManager: false } }],
    ]);
    expect(history[0]).toMatchObject({ actorType: 'user', actorId: manager.id });
  });

  test('adding the same person twice → 409, no second row or event', async () => {
    const { body: team } = await call('manager', 'POST', '/teams', { name: 'Duplicados' });
    await call('manager', 'POST', `/teams/${team.id}/members`, { userId: member.id });
    const again = await writing(0, () =>
      call('manager', 'POST', `/teams/${team.id}/members`, { userId: member.id, isManager: true }),
    );
    expect(again.status).toBe(409);
    const rows = await db.select().from(teamMembers).where(eq(teamMembers.teamId, team.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.isManager).toBe(false);
  });

  test('a user or a team of another company → 404', async () => {
    const { body: team } = await call('manager', 'POST', '/teams', { name: 'Fronteira' });
    const { body: theirs } = await call('otherAdmin', 'POST', '/teams', { name: 'Deles' });

    const foreignUser = await writing(0, () =>
      call('manager', 'POST', `/teams/${team.id}/members`, { userId: otherAdmin.id }),
    );
    const foreignTeam = await writing(0, () =>
      call('manager', 'POST', `/teams/${theirs.id}/members`, { userId: member.id }),
    );
    const unknownTeam = await writing(0, () =>
      call('manager', 'POST', `/teams/${newId()}/members`, { userId: member.id }),
    );
    for (const res of [foreignUser, foreignTeam, unknownTeam]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    }
    // And the other company's team is not in our list.
    expect((await listAll('admin', '/teams')).map((x) => x.id)).not.toContain(theirs.id);
    expect((await listAll('otherAdmin', '/teams')).map((x) => x.id)).toEqual([theirs.id]);
  });

  test.each(['member', 'guest'] as const)('%s cannot create teams or add members', async (who) => {
    const { body: team } = await call('manager', 'POST', '/teams', { name: `Fechado ${who}` });
    const create = await writing(0, () => call(who, 'POST', '/teams', { name: 'Meu time' }));
    const add = await writing(0, () =>
      call(who, 'POST', `/teams/${team.id}/members`, { userId: member.id }),
    );
    expect(create.status).toBe(403);
    expect(add.status).toBe(403);
    const [row] = await db.select({ n: count() }).from(teams).where(eq(teams.name, 'Meu time'));
    expect(row!.n).toBe(0);
  });

  test('a guest lists only the teams it is in', async () => {
    const { body: mine } = await call('manager', 'POST', '/teams', { name: 'Com convidado' });
    await call('manager', 'POST', '/teams', { name: 'Sem convidado' });
    const loner = await createTestUser(db, admin, { role: 'guest' });
    await call('manager', 'POST', `/teams/${mine.id}/members`, { userId: loner.id });

    const lonerCookie = await loginAs(app, loner);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/teams',
      headers: { cookie: lonerCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((x: { id: string }) => x.id)).toEqual([mine.id]);
  });
});

describe('clients', () => {
  test('create and list; accents and emoji survive; one client.created event', async () => {
    const name = 'Revisão – ação 🚀';
    const { status, body } = await writing(1, () => call('manager', 'POST', '/clients', { name }));
    expect(status).toBe(201);
    expect(body).toEqual({
      id: expect.stringMatching(ULID),
      name,
      // Runrun.it's "Código" (migration 0034); none for a client made here.
      code: null,
      isActive: true,
      createdAt: t.clock.now().toISOString(),
      updatedAt: t.clock.now().toISOString(),
    });

    const listed = (await listAll('member', '/clients')).find((c) => c.id === body.id);
    expect(listed).toEqual(body);
    const [row] = await db.select().from(clients).where(eq(clients.id, body.id));
    expect(row).toMatchObject({ name, companyId: manager.companyId, isActive: true });

    const history = await eventsOf(body.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      type: 'client.created',
      entityType: 'client',
      actorType: 'user',
      actorId: manager.id,
      companyId: manager.companyId,
      payload: { after: { name, isActive: true } },
    });
  });

  test('PATCH emits client.updated with only the changed fields', async () => {
    const client = await newClient('Antes');
    t.clock.advance(5_000);
    try {
      const renamed = await writing(1, () =>
        call('manager', 'PATCH', `/clients/${client.id}`, { name: 'Depois', isActive: true }),
      );
      expect(renamed.status).toBe(200);
      expect(renamed.body).toEqual({
        ...client,
        name: 'Depois',
        updatedAt: t.clock.now().toISOString(),
      });
      expect(renamed.body.updatedAt).not.toBe(client.createdAt);

      const both = await writing(1, () =>
        call('admin', 'PATCH', `/clients/${client.id}`, { name: 'Por fim', isActive: false }),
      );
      expect(both.body).toMatchObject({ name: 'Por fim', isActive: false });

      const history = await eventsOf(client.id);
      expect(history.map((e) => [e.type, e.payload])).toEqual([
        ['client.created', { after: { name: 'Antes', isActive: true } }],
        // `isActive` was sent but did not change: it is on neither side.
        ['client.updated', { before: { name: 'Antes' }, after: { name: 'Depois' } }],
        [
          'client.updated',
          {
            before: { name: 'Depois', isActive: true },
            after: { name: 'Por fim', isActive: false },
          },
        ],
      ]);
      expect(history[2]).toMatchObject({ actorId: admin.id });
      expect((await listAll('member', '/clients')).find((c) => c.id === client.id)).toEqual(
        both.body,
      );
    } finally {
      t.clock.reset();
    }
  });

  test('a PATCH that changes nothing answers 200 and emits nothing', async () => {
    const client = await newClient('Parado');
    t.clock.advance(5_000);
    try {
      const same = await writing(0, () =>
        call('manager', 'PATCH', `/clients/${client.id}`, { name: 'Parado', isActive: true }),
      );
      expect(same.status).toBe(200);
      expect(same.body).toEqual(client);
    } finally {
      t.clock.reset();
    }
  });

  test('bad bodies → 400, nothing written', async () => {
    const client = await newClient('Validação');
    const cases: Array<[method: 'POST' | 'PATCH', path: string, payload: unknown]> = [
      ['POST', '/clients', {}],
      ['POST', '/clients', { name: '   ' }],
      ['POST', '/clients', { name: 'x'.repeat(256) }],
      ['POST', '/clients', { name: 'Ok', companyId: otherAdmin.companyId }],
      ['PATCH', `/clients/${client.id}`, {}],
      ['PATCH', `/clients/${client.id}`, { name: '' }],
      ['PATCH', `/clients/${client.id}`, { id: newId() }],
      ['PATCH', `/clients/${client.id}`, { isActive: 'sim' }],
    ];
    for (const [method, path, payload] of cases) {
      const res = await writing(0, () => call('manager', method, path, payload));
      expect([method, payload, res.status]).toEqual([method, payload, 400]);
      expect(res.body.error.code).toBe('validation');
    }
  });

  test('member POST and PATCH → 403', async () => {
    const client = await newClient('Só leitura');
    const create = await writing(0, () => call('member', 'POST', '/clients', { name: 'Não' }));
    const patch = await writing(0, () =>
      call('member', 'PATCH', `/clients/${client.id}`, { name: 'Não' }),
    );
    expect(create.status).toBe(403);
    expect(create.body.error.code).toBe('forbidden');
    expect(patch.status).toBe(403);
  });

  test('guest GET /clients and /projects → 404; its writes → 403', async () => {
    for (const path of ['/clients', '/projects', '/projects?clientId=' + newId()]) {
      const { status, body } = await call('guest', 'GET', path);
      expect(status).toBe(404);
      expect(body.error.code).toBe('not_found');
    }
    const create = await writing(0, () => call('guest', 'POST', '/clients', { name: 'Não' }));
    expect(create.status).toBe(403);
  });

  test('a client of another company is not listed and cannot be changed (404)', async () => {
    const theirs = await newClient('Cliente deles', 'otherAdmin');
    const ours = await newClient('Cliente nosso');

    const ourIds = (await listAll('admin', '/clients')).map((c) => c.id);
    expect(ourIds).toContain(ours.id);
    expect(ourIds).not.toContain(theirs.id);
    expect((await listAll('otherAdmin', '/clients')).map((c) => c.id)).toEqual([theirs.id]);

    for (const id of [theirs.id, newId(), 'nao-e-um-id']) {
      const res = await writing(0, () =>
        call('admin', 'PATCH', `/clients/${id}`, { name: 'Invadido' }),
      );
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    }
    const [row] = await db.select().from(clients).where(eq(clients.id, theirs.id));
    expect(row!.name).toBe('Cliente deles');
  });

  test('pages walk the whole list in name order, each client once', async () => {
    for (const name of ['beta', 'Beta', 'Ágil', 'alfa', 'beta']) await newClient(name);
    const all = await listAll('member', '/clients');
    const paged = await listAll('member', '/clients', 3);
    expect(paged.map((c) => c.id)).toEqual(all.map((c) => c.id));
    expect(new Set(paged.map((c) => c.id)).size).toBe(paged.length);
    const [row] = await db
      .select({ n: count() })
      .from(clients)
      .where(eq(clients.companyId, admin.companyId));
    expect(all).toHaveLength(row!.n);
  });
});

describe('projects', () => {
  test('create, list and filter by client; one project.created event', async () => {
    const client = await newClient('Cliente A');
    const otherClient = await newClient('Cliente B');
    const { status, body } = await writing(1, () =>
      call('manager', 'POST', '/projects', { clientId: client.id, name: 'Campanha de verão' }),
    );
    expect(status).toBe(201);
    expect(body).toEqual({
      id: expect.stringMatching(ULID),
      clientId: client.id,
      name: 'Campanha de verão',
      isClosed: false,
      // The project page's fields (migration 0034), empty for a new project.
      closedAt: null,
      description: null,
      startsOn: null,
      desiredDueOn: null,
      isVisibleToEveryone: true,
      createdAt: t.clock.now().toISOString(),
      updatedAt: t.clock.now().toISOString(),
    });
    const { body: second } = await call('admin', 'POST', '/projects', {
      clientId: otherClient.id,
      name: 'Outro',
      isClosed: true,
    });
    expect(second.isClosed).toBe(true);

    const all = (await listAll('member', '/projects')).map((p) => p.id);
    expect(all).toEqual(expect.arrayContaining([body.id, second.id]));
    expect(await listAll('member', `/projects?clientId=${client.id}`)).toEqual([body]);
    expect(await listAll('member', `/projects?clientId=${otherClient.id}`)).toEqual([second]);

    const history = await eventsOf(body.id);
    expect(history.map((e) => [e.type, e.entityType, e.payload])).toEqual([
      [
        'project.created',
        'project',
        {
          after: {
            clientId: client.id,
            name: 'Campanha de verão',
            isClosed: false,
            closedAt: null,
            description: null,
            startsOn: null,
            desiredDueOn: null,
            isVisibleToEveryone: true,
          },
        },
      ],
    ]);
  });

  test('a project with a client from another company → 404, nothing written', async () => {
    const theirs = await newClient('Cliente da outra', 'otherAdmin');
    const before = await db.select({ n: count() }).from(projects);
    for (const clientId of [theirs.id, newId()]) {
      const res = await writing(0, () =>
        call('admin', 'POST', '/projects', { clientId, name: 'Projeto fantasma' }),
      );
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    }
    expect(await db.select({ n: count() }).from(projects)).toEqual(before);

    // Filtering by a client that is not ours is the same 404.
    const filtered = await call('admin', 'GET', `/projects?clientId=${theirs.id}`);
    expect(filtered.status).toBe(404);
  });

  test('PATCH emits project.updated with only the changed fields', async () => {
    const client = await newClient('Origem');
    const target = await newClient('Destino');
    const theirs = await newClient('Destino proibido', 'otherAdmin');
    const { body: project } = await call('manager', 'POST', '/projects', {
      clientId: client.id,
      name: 'Site',
    });

    const closed = await writing(1, () =>
      call('manager', 'PATCH', `/projects/${project.id}`, { isClosed: true, name: 'Site' }),
    );
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ id: project.id, isClosed: true, name: 'Site' });

    const moved = await writing(1, () =>
      call('manager', 'PATCH', `/projects/${project.id}`, { clientId: target.id, name: 'Portal' }),
    );
    expect(moved.body).toMatchObject({ clientId: target.id, name: 'Portal', isClosed: true });

    const stolen = await writing(0, () =>
      call('manager', 'PATCH', `/projects/${project.id}`, { clientId: theirs.id }),
    );
    expect(stolen.status).toBe(404);
    const unchanged = await writing(0, () =>
      call('manager', 'PATCH', `/projects/${project.id}`, { clientId: target.id }),
    );
    expect(unchanged.status).toBe(200);

    const history = await eventsOf(project.id);
    expect(history.map((e) => [e.type, e.payload])).toEqual([
      [
        'project.created',
        {
          after: {
            clientId: client.id,
            name: 'Site',
            isClosed: false,
            closedAt: null,
            description: null,
            startsOn: null,
            desiredDueOn: null,
            isVisibleToEveryone: true,
          },
        },
      ],
      // Closing also records when ("Data de entrega" on the project pages).
      [
        'project.updated',
        {
          before: { isClosed: false, closedAt: null },
          after: { isClosed: true, closedAt: t.clock.now().toISOString() },
        },
      ],
      [
        'project.updated',
        {
          before: { clientId: client.id, name: 'Site' },
          after: { clientId: target.id, name: 'Portal' },
        },
      ],
    ]);
    const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
    expect(row).toMatchObject({ clientId: target.id, name: 'Portal', isClosed: true });
  });

  test('a project of another company cannot be changed (404); member → 403', async () => {
    const theirClient = await newClient('Cliente X', 'otherAdmin');
    const { body: theirs } = await call('otherAdmin', 'POST', '/projects', {
      clientId: theirClient.id,
      name: 'Deles',
    });
    const ourClient = await newClient('Cliente Y');
    const { body: ours } = await call('manager', 'POST', '/projects', {
      clientId: ourClient.id,
      name: 'Nosso',
    });

    for (const id of [theirs.id, newId()]) {
      const res = await writing(0, () =>
        call('admin', 'PATCH', `/projects/${id}`, { name: 'Invadido' }),
      );
      expect(res.status).toBe(404);
    }
    expect((await listAll('admin', '/projects')).map((p) => p.id)).not.toContain(theirs.id);
    expect((await listAll('otherAdmin', '/projects')).map((p) => p.id)).toEqual([theirs.id]);

    const create = await writing(0, () =>
      call('member', 'POST', '/projects', { clientId: ourClient.id, name: 'Não' }),
    );
    const patch = await writing(0, () =>
      call('member', 'PATCH', `/projects/${ours.id}`, { name: 'Não' }),
    );
    expect(create.status).toBe(403);
    expect(patch.status).toBe(403);
    const empty = await writing(0, () => call('manager', 'PATCH', `/projects/${ours.id}`, {}));
    expect(empty.status).toBe(400);
  });
});

describe('service tokens', () => {
  test('read:all reads; writing needs write:all as well', async () => {
    const reader = { bearer: await serviceToken(['read:all']) };
    const writer = { bearer: await serviceToken(['read:all', 'write:all']) };
    const client = await newClient('Para a integração');

    expect((await listAll(reader, '/clients')).map((c) => c.id)).toContain(client.id);
    for (const path of ['/users', '/teams', '/projects']) {
      expect((await call(reader, 'GET', path)).status).toBe(200);
    }
    const refused = await writing(0, () => call(reader, 'POST', '/clients', { name: 'Não' }));
    expect(refused.status).toBe(403);

    const created = await writing(1, () =>
      call(writer, 'POST', '/clients', { name: 'Da integração' }),
    );
    expect(created.status).toBe(201);
    const [event] = await eventsOf(created.body.id);
    expect(event).toMatchObject({ type: 'client.created', actorType: 'service' });
    // Creating users stays with admins.
    const user = await writing(0, () =>
      call(writer, 'POST', '/users', {
        username: 'robo',
        name: 'Robô',
        role: 'member',
        password: 'senha-inicial-123',
      }),
    );
    expect(user.status).toBe(403);
  });
});

describe('OpenAPI', () => {
  test('the document lists the new routes with their schemas; nothing under /api/v1.0', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    const doc = res.json();
    const expected: Record<string, string[]> = {
      '/api/v1/users': ['get', 'post'],
      '/api/v1/users/{id}': ['delete', 'get', 'patch'],
      '/api/v1/teams': ['get', 'post'],
      '/api/v1/teams/{id}/members': ['post'],
      '/api/v1/clients': ['get', 'post'],
      // GET: a client's page (Empresa › Clientes).
      '/api/v1/clients/{id}': ['get', 'patch'],
      '/api/v1/projects': ['get', 'post'],
      // GET: the project page (Empresa › Projetos).
      '/api/v1/projects/{id}': ['get', 'patch'],
      '/api/v1/me/preferences': ['patch'],
    };
    for (const [path, methods] of Object.entries(expected)) {
      expect(Object.keys(doc.paths[path] ?? {}).sort()).toEqual([...methods].sort());
    }
    const list = doc.paths['/api/v1/projects'].get;
    expect(list.parameters.map((p: { name: string }) => p.name).sort()).toEqual([
      'clientId',
      'cursor',
      'limit',
    ]);
    expect(list.responses['200'].content['application/json'].schema.properties).toHaveProperty(
      'nextCursor',
    );
    expect(app.routeTable.filter((route) => route.url.startsWith('/api/v1.0'))).toEqual([]);
  });
});
