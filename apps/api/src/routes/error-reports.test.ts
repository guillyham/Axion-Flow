// The error registry through the API: the API records its own unhandled errors (never a body,
// password, token or cookie), the web app's reports are grouped by fingerprint, a person cannot
// flood it (rate limit, size caps, occurrences kept per group), "Reportar problema" attaches to
// the latest error, and only admins see the registry and change a group's status (404 for the rest).
import { errorGroups, errorGroupUsers, errorOccurrences, events, type Db } from '@rr/db';
import { ERROR_OCCURRENCES_KEPT, ERROR_REPORTS_PER_MINUTE } from '@rr/shared';
import { asc, eq, sql } from 'drizzle-orm';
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
let member: TestUser;
let otherMember: TestUser;
const cookies = new Map<string, string>();

type Reply = { status: number; body: any };

async function call(
  who: TestUser | null,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: who ? { cookie: cookies.get(who.id)! } : {},
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

/** A browser error report as the web app sends it. */
function browserReport(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'browser_error',
    message: 'Cannot read properties of undefined',
    stack:
      'TypeError: Cannot read properties of undefined\n    at TaskTitle (http://localhost:5173/src/task/TaskTitle.tsx:12:34)',
    path: '/tasks/12',
    userAgent: 'Mozilla/5.0 (test)',
    appBuild: 'test-build',
    ...overrides,
  };
}

const report = (who: TestUser, overrides: Record<string, unknown> = {}) =>
  call(who, 'POST', '/error-reports', browserReport(overrides));

async function allGroups() {
  return db.select().from(errorGroups).orderBy(asc(errorGroups.createdAt));
}

async function occurrencesOf(groupId: string) {
  return db
    .select()
    .from(errorOccurrences)
    .where(eq(errorOccurrences.groupId, groupId))
    .orderBy(asc(errorOccurrences.occurredAt));
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  // Test-only routes that fail the way a bug does: registered before the app is ready.
  app.post('/api/v1/test-crash', async () => {
    throw new Error('Something broke inside');
  });
  app.get('/api/v1/test-crash/:number', async () => {
    throw new Error('Something broke on a task');
  });
  app.get('/api/v1/test-failed-query', async () => {
    await db.execute(sql`select id from table_not_migrated_yet where id = ${'private-value'}`);
  });
  ({ admin, member } = await seedCompany(db));
  otherMember = await createTestUser(db, admin, { role: 'member', name: 'Outra Pessoa' });
  for (const user of [admin, member, otherMember]) cookies.set(user.id, await loginAs(app, user));
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  // The rate limit counts per minute of the app's clock: each test starts in a minute of its own.
  t.clock.advance(61_000);
  await db.delete(errorOccurrences);
  await db.delete(errorGroupUsers);
  await db.delete(errorGroups);
});

describe('the API records its own unhandled errors', () => {
  test('a 5xx is recorded with route, method, status, message, stack, actor, request id and time', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/test-crash?token=secret-token-value',
      headers: { cookie: cookies.get(member.id)!, authorization: 'Bearer not-a-real-token' },
      payload: { password: 'hunter2', note: 'private text' },
    });
    expect(res.statusCode).toBe(500);

    const [group] = await allGroups();
    expect(group).toMatchObject({
      kind: 'server_error',
      message: 'Something broke inside',
      route: '/api/v1/test-crash',
      status: 'open',
      occurrenceCount: 1,
    });
    const [occurrence] = await occurrencesOf(group!.id);
    expect(occurrence).toMatchObject({
      method: 'POST',
      statusCode: 500,
      path: '/api/v1/test-crash',
      message: 'Something broke inside',
    });
    expect(occurrence!.stack).toContain('Something broke inside');
    expect(occurrence!.requestId).toEqual(expect.any(String));
    expect(occurrence!.occurredAt).toEqual(t.clock.now());
  });

  // Regression (error export of 2026-12-04): a failed query was kept as "Failed query: …" alone,
  // so nobody could tell a missing table from a broken constraint. The log had the reason; the
  // registry now keeps it too: the SQLSTATE and names, never the values.
  test('a failed query keeps the PostgreSQL reason, without the values it was sent', async () => {
    const res = await call(member, 'GET', '/test-failed-query');
    expect(res.status).toBe(500);

    const [group] = await allGroups();
    expect(group!.message).toContain('Failed query: select id from table_not_migrated_yet');
    expect(group!.message).toContain('PostgreSQL 42P01');
    const [occurrence] = await occurrencesOf(group!.id);
    expect(occurrence!.message).toContain('PostgreSQL 42P01');
    expect(occurrence!.stack).toContain('PostgreSQL 42P01');
    expect(JSON.stringify([group, occurrence])).not.toContain('private-value');
  });

  test('never records the body, a password, a token or a cookie', async () => {
    const cookie = cookies.get(member.id)!;
    await app.inject({
      method: 'POST',
      url: '/api/v1/test-crash?token=secret-token-value',
      headers: { cookie, authorization: 'Bearer not-a-real-token' },
      payload: { password: 'hunter2', note: 'private text' },
    });
    const stored = JSON.stringify({
      groups: await allGroups(),
      occurrences: await db.select().from(errorOccurrences),
    });
    for (const secret of ['hunter2', 'private text', 'secret-token-value', 'not-a-real-token']) {
      expect(stored).not.toContain(secret);
    }
    expect(stored).not.toContain(cookie.split('=')[1]!);
  });

  test('the person who ran into it is the actor', async () => {
    await call(member, 'POST', '/test-crash');
    const [group] = await allGroups();
    const [occurrence] = await occurrencesOf(group!.id);
    expect(occurrence!.userId).toBe(member.id);
    expect(group!.companyId).toBe(member.companyId);
  });

  test('a request nobody signed in for is recorded too, without a person', async () => {
    const res = await call(null, 'POST', '/test-crash');
    expect(res.status).toBe(500);
    const [group] = await allGroups();
    const [occurrence] = await occurrencesOf(group!.id);
    expect(occurrence!.userId).toBeNull();
    expect(group!.userCount).toBe(0);
  });

  test('the same failure on two tasks is one group, by the route pattern', async () => {
    await call(member, 'GET', '/test-crash/1');
    await call(member, 'GET', '/test-crash/2');
    const groups = await allGroups();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ route: '/api/v1/test-crash/:number', occurrenceCount: 2 });
  });

  test('a 4xx is the caller’s mistake, not a bug: nothing is recorded', async () => {
    await call(member, 'GET', '/tasks/999999');
    await call(member, 'POST', '/error-reports', { kind: 'nonsense' });
    expect(await allGroups()).toHaveLength(0);
  });
});

describe('reports from the web app', () => {
  test('a report is recorded with path, message, stack, user agent, build, person and time', async () => {
    const res = await report(member);
    expect(res.status, JSON.stringify(res.body)).toBe(204);

    const [group] = await allGroups();
    expect(group).toMatchObject({
      kind: 'browser_error',
      message: 'Cannot read properties of undefined',
      route: '/tasks/:number',
      topFrame: 'TaskTitle (http://localhost:5173/src/task/TaskTitle.tsx:12:34)',
      userCount: 1,
    });
    const [occurrence] = await occurrencesOf(group!.id);
    expect(occurrence).toMatchObject({
      userId: member.id,
      path: '/tasks/12',
      userAgent: 'Mozilla/5.0 (test)',
      appBuild: 'test-build',
    });
    expect(occurrence!.occurredAt).toEqual(t.clock.now());
  });

  test('a failed API call keeps its method and status', async () => {
    await report(member, {
      kind: 'api_failure',
      message: 'HTTP 502',
      stack: null,
      method: 'GET',
      statusCode: 502,
    });
    const [group] = await allGroups();
    const [occurrence] = await occurrencesOf(group!.id);
    expect(occurrence).toMatchObject({ method: 'GET', statusCode: 502 });
  });

  test('nobody signed in cannot send reports', async () => {
    expect((await call(null, 'POST', '/error-reports', browserReport())).status).toBe(401);
    expect(await allGroups()).toHaveLength(0);
  });

  test('the API’s own kind cannot be sent from the browser', async () => {
    const res = await report(member, { kind: 'server_error' });
    expect(res.status).toBe(400);
  });

  test('a report over the size caps is refused', async () => {
    expect((await report(member, { message: 'x'.repeat(1001) })).status).toBe(400);
    expect((await report(member, { stack: 'x'.repeat(40_000) })).status).toBe(413);
    expect(await allGroups()).toHaveLength(0);
  });
});

describe('grouping by fingerprint', () => {
  test('identical errors are one group with first and last seen, count and distinct people', async () => {
    const start = t.clock.now();
    await report(member);
    t.clock.advance(60_000);
    await report(member);
    t.clock.advance(60_000);
    await report(otherMember);

    const groups = await allGroups();
    expect(groups).toHaveLength(1);
    const [group] = groups;
    expect(group!.occurrenceCount).toBe(3);
    expect(group!.userCount).toBe(2);
    expect(group!.firstSeenAt).toEqual(start);
    expect(group!.lastSeenAt).toEqual(new Date(start.getTime() + 120_000));
    expect(await occurrencesOf(group!.id)).toHaveLength(3);
  });

  test('a different kind, message, top frame or route is another group', async () => {
    await report(member);
    await report(member, { kind: 'render_error' });
    await report(member, { message: 'Another message' });
    await report(member, { stack: 'Error\n    at Elsewhere (http://x/other.tsx:1:1)' });
    await report(member, { path: '/eu' });
    expect(await allGroups()).toHaveLength(5);
  });

  test('a cache-busting query in the stack does not split a group', async () => {
    await report(member, { stack: 'Error\n    at A (http://x/a.tsx?t=111:1:1)' });
    await report(member, { stack: 'Error\n    at A (http://x/a.tsx?t=222:1:1)' });
    expect(await allGroups()).toHaveLength(1);
  });

  test(`each group keeps only its newest ${ERROR_OCCURRENCES_KEPT} occurrences, and still counts them all`, async () => {
    const start = t.clock.now();
    const total = ERROR_OCCURRENCES_KEPT + 3;
    for (let index = 0; index < total; index++) {
      t.clock.advance(1000);
      await call(member, 'POST', '/test-crash');
    }
    const [group] = await allGroups();
    expect(group!.occurrenceCount).toBe(total);
    const kept = await occurrencesOf(group!.id);
    expect(kept).toHaveLength(ERROR_OCCURRENCES_KEPT);
    expect(kept[0]!.occurredAt.getTime()).toBe(start.getTime() + 4000);
  });

  test('a resolved error that happens again opens again, by the system, with an event', async () => {
    await report(member);
    const [group] = await allGroups();
    await call(admin, 'PATCH', `/error-groups/${group!.id}`, { status: 'resolved' });
    await report(member);

    const [after] = await allGroups();
    expect(after!.status).toBe('open');
    const history = await db
      .select()
      .from(events)
      .where(eq(events.entityId, group!.id))
      .orderBy(asc(events.seq));
    expect(history.map((event) => [event.actorType, event.payload])).toEqual([
      ['user', { before: { status: 'open' }, after: { status: 'resolved' } }],
      ['system', { before: { status: 'resolved' }, after: { status: 'open' } }],
    ]);
  });

  test('an ignored error stays ignored when it happens again', async () => {
    await report(member);
    const [group] = await allGroups();
    await call(admin, 'PATCH', `/error-groups/${group!.id}`, { status: 'ignored' });
    await report(member);
    const [after] = await allGroups();
    expect(after!.status).toBe('ignored');
    expect(after!.occurrenceCount).toBe(2);
  });
});

describe('rate limit', () => {
  test(`a person may send ${ERROR_REPORTS_PER_MINUTE} reports a minute; more get 429 and are not stored`, async () => {
    for (let index = 0; index < ERROR_REPORTS_PER_MINUTE; index++) {
      expect((await report(otherMember, { message: `Erro ${index}` })).status).toBe(204);
    }
    const refused = await report(otherMember, { message: 'One too many' });
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe('rate_limited');
    expect(await allGroups()).toHaveLength(ERROR_REPORTS_PER_MINUTE);

    // Somebody else is not held back, and a minute later the person may send again.
    expect((await report(member)).status).toBe(204);
    t.clock.advance(60_000);
    expect((await report(otherMember, { message: 'A minute later' })).status).toBe(204);
  });
});

describe('Reportar problema', () => {
  test('the sentence goes onto the person’s latest error from the last minutes', async () => {
    await report(member);
    const res = await call(member, 'POST', '/error-reports/problem', {
      note: 'Eu estava abrindo a tarefa 12',
      path: '/tasks/12',
    });
    expect(res.status).toBe(200);
    expect(res.body.attachedToError).toBe(true);
    const [group] = await allGroups();
    expect(res.body.groupId).toBe(group!.id);
    const [occurrence] = await occurrencesOf(group!.id);
    expect(occurrence!.note).toBe('Eu estava abrindo a tarefa 12');
  });

  test('with no recent error it stands alone as a manual report', async () => {
    await report(member);
    t.clock.advance(60 * 60_000);
    const res = await call(member, 'POST', '/error-reports/problem', {
      note: 'O quadro não carrega',
      path: '/boards/01JDZ8F6X3V9Q2K7M4N5P6R7S8',
    });
    expect(res.body.attachedToError).toBe(false);
    const manual = (await allGroups()).find((group) => group.kind === 'manual_report');
    expect(manual).toMatchObject({ message: 'O quadro não carrega', route: '/boards/:id' });
    const [occurrence] = await occurrencesOf(manual!.id);
    expect(occurrence!.note).toBe('O quadro não carrega');
  });

  test('another person’s error is never used', async () => {
    await report(otherMember);
    const res = await call(member, 'POST', '/error-reports/problem', {
      note: 'Travou',
      path: '/eu',
    });
    expect(res.body.attachedToError).toBe(false);
  });
});

describe('only admins see the registry', () => {
  test('an admin lists the groups, newest first or most frequent first', async () => {
    await report(member, { message: 'Raro' });
    t.clock.advance(1000);
    await report(member, { message: 'Frequente' });
    await report(otherMember, { message: 'Frequente' });
    t.clock.advance(1000);
    await report(member, { message: 'Recente' });

    const recent = await call(admin, 'GET', '/error-groups');
    expect(recent.status).toBe(200);
    expect(recent.body.items.map((group: any) => group.message)).toEqual([
      'Recente',
      'Frequente',
      'Raro',
    ]);
    const frequent = await call(admin, 'GET', '/error-groups?sort=frequent');
    expect(frequent.body.items[0]).toMatchObject({
      message: 'Frequente',
      occurrenceCount: 2,
      userCount: 2,
      status: 'open',
    });
  });

  test('an admin filters by status', async () => {
    await report(member, { message: 'Um' });
    await report(member, { message: 'Dois' });
    const [first] = await allGroups();
    await call(admin, 'PATCH', `/error-groups/${first!.id}`, { status: 'resolved' });
    const open = await call(admin, 'GET', '/error-groups?status=open');
    expect(open.body.items.map((group: any) => group.message)).toEqual(['Dois']);
  });

  test('an admin opens a group to see its occurrences and stacks, newest first', async () => {
    await report(member);
    t.clock.advance(1000);
    await report(otherMember);
    const [group] = await allGroups();
    const res = await call(admin, 'GET', `/error-groups/${group!.id}`);
    expect(res.status).toBe(200);
    expect(res.body.occurrences).toHaveLength(2);
    expect(res.body.occurrences[0]).toMatchObject({
      userId: otherMember.id,
      userName: 'Outra Pessoa',
      path: '/tasks/12',
      appBuild: 'test-build',
    });
    expect(res.body.occurrences[0].stack).toContain('TaskTitle');
  });

  test('an admin changes the status, through a command with its event', async () => {
    await report(member);
    const [group] = await allGroups();
    const res = await call(admin, 'PATCH', `/error-groups/${group!.id}`, { status: 'resolved' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('resolved');
    const [event] = await db.select().from(events).where(eq(events.entityId, group!.id));
    expect(event).toMatchObject({
      type: 'error_group.updated',
      actorId: admin.id,
      payload: { before: { status: 'open' }, after: { status: 'resolved' } },
    });
  });

  test('setting the status it already has changes nothing and writes no event', async () => {
    await report(member);
    const [group] = await allGroups();
    const res = await call(admin, 'PATCH', `/error-groups/${group!.id}`, { status: 'open' });
    expect(res.status).toBe(200);
    expect(await db.select().from(events).where(eq(events.entityId, group!.id))).toHaveLength(0);
  });

  test.each(['member', 'manager', 'guest'] as const)(
    'a %s gets 404 for the list, a group and a status change',
    async (role) => {
      const person = role === 'member' ? member : await createTestUser(db, admin, { role });
      if (!cookies.has(person.id)) cookies.set(person.id, await loginAs(app, person));
      await report(member);
      const [group] = await allGroups();

      expect((await call(person, 'GET', '/error-groups')).status).toBe(404);
      expect((await call(person, 'GET', `/error-groups/${group!.id}`)).status).toBe(404);
      const change = await call(person, 'PATCH', `/error-groups/${group!.id}`, {
        status: 'ignored',
      });
      expect(change.status).toBe(404);
      const [after] = await allGroups();
      expect(after!.status).toBe('open');
    },
  );

  test('an admin of another company sees none of these groups', async () => {
    const other = await seedCompany(db, { name: 'Outra Empresa' });
    cookies.set(other.admin.id, await loginAs(app, other.admin));
    await report(member);
    const [group] = await allGroups();
    expect((await call(other.admin, 'GET', '/error-groups')).body.items).toEqual([]);
    expect((await call(other.admin, 'GET', `/error-groups/${group!.id}`)).status).toBe(404);
  });

  test('nobody signed in gets 401', async () => {
    expect((await call(null, 'GET', '/error-groups')).status).toBe(401);
  });
});

describe('export for the developers', () => {
  test('an admin exports every group of the filter with its occurrences and stacks', async () => {
    await report(member, { message: 'Aberto e frequente' });
    await report(otherMember, { message: 'Aberto e frequente' });
    t.clock.advance(1000);
    await report(member, { message: 'Aberto e raro' });
    await report(member, { message: 'Já resolvido' });
    const resolved = (await allGroups()).find((group) => group.message === 'Já resolvido');
    await call(admin, 'PATCH', `/error-groups/${resolved!.id}`, { status: 'resolved' });

    const res = await call(admin, 'GET', '/error-groups/export?sort=frequent&status=open');

    expect(res.status).toBe(200);
    expect(res.body.filters).toEqual({ sort: 'frequent', status: 'open' });
    expect(res.body.exportedAt).toEqual(expect.any(String));
    expect(res.body.items.map((group: any) => group.message)).toEqual([
      'Aberto e frequente',
      'Aberto e raro',
    ]);
    const [frequent] = res.body.items;
    expect(frequent).toMatchObject({
      kind: 'browser_error',
      route: '/tasks/:number',
      status: 'open',
      occurrenceCount: 2,
      userCount: 2,
    });
    expect(frequent.occurrences).toHaveLength(2);
    expect(frequent.occurrences[0]).toMatchObject({
      userName: 'Outra Pessoa',
      path: '/tasks/12',
      userAgent: 'Mozilla/5.0 (test)',
      appBuild: 'test-build',
    });
    expect(frequent.occurrences[0].stack).toContain('TaskTitle');
  });

  test('without a status filter the export has every group', async () => {
    await report(member, { message: 'Um' });
    await report(member, { message: 'Dois' });
    const [first] = await allGroups();
    await call(admin, 'PATCH', `/error-groups/${first!.id}`, { status: 'ignored' });

    const res = await call(admin, 'GET', '/error-groups/export');

    expect(res.body.filters).toEqual({ sort: 'recent', status: null });
    expect(res.body.items).toHaveLength(2);
  });

  test('the export carries no cookie or session of whoever ran into the error', async () => {
    await report(member);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/error-groups/export',
      headers: { cookie: cookies.get(admin.id)! },
    });
    for (const user of [admin, member]) {
      expect(res.body).not.toContain(cookies.get(user.id)!.split('=')[1]!.split(';')[0]!);
    }
  });

  test.each(['member', 'manager', 'guest'] as const)(
    'a %s gets 404 for the export',
    async (role) => {
      const person = role === 'member' ? member : await createTestUser(db, admin, { role });
      if (!cookies.has(person.id)) cookies.set(person.id, await loginAs(app, person));
      await report(member);
      expect((await call(person, 'GET', '/error-groups/export')).status).toBe(404);
    },
  );

  test('an admin of another company exports none of these groups', async () => {
    const other = await seedCompany(db, { name: 'Outra Empresa Export' });
    cookies.set(other.admin.id, await loginAs(app, other.admin));
    await report(member);
    expect((await call(other.admin, 'GET', '/error-groups/export')).body.items).toEqual([]);
  });

  test('nobody signed in gets 401 for the export', async () => {
    expect((await call(null, 'GET', '/error-groups/export')).status).toBe(401);
  });
});
