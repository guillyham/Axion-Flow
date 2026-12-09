// Delivery 1, task A6: reading notifications, marking them read, and the live push (spec §26).
//
// Notifications are made here by the `notifications.create` command the worker runs, called as
// the system, so these tests do not depend on the worker's rules (those are tested in
// apps/worker/src/notifications.test.ts).
import { events, notifications, type Db } from '@rr/db';
import { newId, type StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';
import { createNotifications } from '../commands/notifications.js';
import type { EventFeed } from '../realtime/feed.js';
import { createRelay, type LiveConnection, type ServerMessage } from '../realtime/relay.js';
import {
  actorFor,
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
} from '../test/helpers.js';
import type { TestApp, TestUser } from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let colleague: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'colleague', string>;
type Who = keyof typeof cookies;
let board: any;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;

type Reply = { status: number; body: any };

async function call(
  who: Who | null,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  payload?: object,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: who === null ? {} : { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function newTask(title: string): Promise<any> {
  const res = await call('admin', 'POST', '/tasks', { boardId: board.id, projectId, title });
  expect(res.status).toBe(201);
  return res.body;
}

/** One notification for `user`, made by the system as the worker makes it. */
async function notify(
  user: TestUser,
  task: { id: string },
  kind: 'assigned' | 'comment' | 'mention' | 'followup_pending' = 'assigned',
  actorId: string | null = admin.id,
): Promise<string> {
  const { result } = await executeCommand(
    db,
    { actor: systemActor(user.companyId), now: t.clock.now() },
    createNotifications,
    {
      sourceEventId: newId(),
      items: [{ userId: user.id, kind, taskId: task.id, actorId, data: {} }],
    },
  );
  t.clock.advance(1000);
  return result[0]!.id;
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function clearNotifications(user: TestUser): Promise<void> {
  // Test isolation only: notifications are not history, unlike `events`.
  await db.delete(notifications).where(eq(notifications.userId, user.id));
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  colleague = await createTestUser(db, admin, { role: 'member', name: 'Cora Colega' });
  for (const [who, user] of Object.entries({ admin, member, colleague })) {
    cookies[who as Who] = await loginAs(app, user);
  }
  board = (await call('admin', 'POST', '/boards', { name: 'Produto' })).body;
  for (const user of [member, colleague]) {
    await call('admin', 'POST', `/boards/${board.id}/members`, { userId: user.id });
  }
});

beforeEach(async () => {
  await clearNotifications(member);
  await clearNotifications(colleague);
});

afterAll(async () => {
  await t.close();
});

describe('GET /notifications', () => {
  test('a notification a personal rule sent names that rule', async () => {
    const task = await newTask('Avisada por regra');
    const rule = await call('member', 'POST', '/me/automations', {
      name: 'Me avise',
      description: '',
      isEnabled: true,
      trigger: 'mentioned',
      actorScope: 'others',
      triggerStageId: null,
      conditions: {
        boardId: null,
        projectId: null,
        taskTypeId: null,
        stageId: null,
        tag: null,
        urgency: null,
        assignee: null,
        delivery: null,
      },
      actions: [{ kind: 'notify_me' }],
    });
    expect(rule.status).toBe(201);
    // Written as the rule's notify action writes it (apps/api/src/commands/personal-automation-actions.ts).
    await db.insert(notifications).values({
      id: newId(),
      companyId: member.companyId,
      userId: member.id,
      kind: 'automation',
      taskId: task.id,
      actorId: null,
      eventId: newId(),
      data: { automationId: rule.body.id },
      createdAt: t.clock.now(),
      readAt: null,
    });

    const res = await call('member', 'GET', '/notifications');

    expect(res.body.items[0]).toMatchObject({
      kind: 'automation',
      automation: { id: rule.body.id, name: 'Me avise' },
    });
    await call('member', 'DELETE', `/me/automations/${rule.body.id}`);
  });

  test("lists the person's notifications newest first, with task, actor and unread count", async () => {
    const task = await newTask('Revisar contrato');
    const older = await notify(member, task, 'assigned');
    const newer = await notify(member, task, 'followup_pending', null);
    await notify(colleague, task, 'comment');

    const res = await call('member', 'GET', '/notifications');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        {
          id: newer,
          kind: 'followup_pending',
          task: { number: task.number, title: 'Revisar contrato' },
          actor: null,
          commentId: null,
          automation: null,
          note: null,
          createdAt: expect.any(String),
          readAt: null,
        },
        {
          id: older,
          kind: 'assigned',
          task: { number: task.number, title: 'Revisar contrato' },
          actor: { id: admin.id, name: 'Ana Admin' },
          commentId: null,
          automation: null,
          note: null,
          createdAt: expect.any(String),
          readAt: null,
        },
      ],
      nextCursor: null,
      unreadCount: 2,
    });
  });

  test('pages with limit and cursor, newest first', async () => {
    const task = await newTask('Paginada');
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push(await notify(member, task));

    const first = await call('member', 'GET', '/notifications?limit=2');
    const second = await call(
      'member',
      'GET',
      `/notifications?limit=2&cursor=${first.body.nextCursor}`,
    );

    expect(first.body.items.map((n: any) => n.id)).toEqual([ids[2], ids[1]]);
    expect(second.body.items.map((n: any) => n.id)).toEqual([ids[0]]);
    expect(second.body.nextCursor).toBeNull();
    expect(second.body.unreadCount).toBe(3);
  });

  test('?unread=true lists only the unread ones', async () => {
    const task = await newTask('Só não lidas');
    const read = await notify(member, task);
    const unread = await notify(member, task);
    await call('member', 'POST', `/notifications/${read}/read`);

    const res = await call('member', 'GET', '/notifications?unread=true');

    expect(res.body.items.map((n: any) => n.id)).toEqual([unread]);
    expect(res.body.unreadCount).toBe(1);
  });

  test('hides notifications for tasks you can no longer see', async () => {
    const kept = await newTask('Continua');
    const gone = await newTask('Apagada');
    const keptId = await notify(member, kept);
    const goneId = await notify(member, gone);
    expect((await call('admin', 'DELETE', `/tasks/${gone.number}`)).status).toBe(204);

    const res = await call('member', 'GET', '/notifications');

    expect(res.body.items.map((n: any) => n.id)).toEqual([keptId]);
    expect(res.body.unreadCount).toBe(1);
    expect((await call('member', 'POST', `/notifications/${goneId}/read`)).status).toBe(404);
  });

  test('needs a login', async () => {
    expect((await call(null, 'GET', '/notifications')).status).toBe(401);
  });
});

describe('POST /notifications/:id/read', () => {
  test('marks it read once, with one notification.read event', async () => {
    const task = await newTask('Lida');
    const id = await notify(member, task);

    const first = await call('member', 'POST', `/notifications/${id}/read`);
    t.clock.advance(5000);
    const again = await call('member', 'POST', `/notifications/${id}/read`);

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ id, readAt: expect.any(String) });
    expect(again.body.readAt).toBe(first.body.readAt);
    const written = (await eventsOf(id)).map((event) => [event.type, event.payload]);
    expect(written).toEqual([
      ['notification.created', expect.anything()],
      ['notification.read', { before: { readAt: null }, after: { readAt: first.body.readAt } }],
    ]);
  });

  test("answers 404 for someone else's notification, as for one that does not exist", async () => {
    const task = await newTask('Alheia');
    const theirs = await notify(colleague, task);

    expect((await call('member', 'POST', `/notifications/${theirs}/read`)).status).toBe(404);
    expect((await call('member', 'POST', `/notifications/${newId()}/read`)).status).toBe(404);
    const [row] = await db.select().from(notifications).where(eq(notifications.id, theirs));
    expect(row!.readAt).toBeNull();
  });
});

describe('POST /notifications/read-all', () => {
  test("marks every unread notification of the person read, and nobody else's", async () => {
    const task = await newTask('Todas');
    const ids = [await notify(member, task), await notify(member, task)];
    const theirs = await notify(colleague, task);

    const res = await call('member', 'POST', '/notifications/read-all');

    expect(res.status).toBe(204);
    expect((await call('member', 'GET', '/notifications')).body.unreadCount).toBe(0);
    for (const id of ids) {
      expect((await eventsOf(id)).map((event) => event.type)).toEqual([
        'notification.created',
        'notification.read',
      ]);
    }
    expect((await call('colleague', 'GET', '/notifications')).body.unreadCount).toBe(1);
    expect((await eventsOf(theirs)).map((event) => event.type)).toEqual(['notification.created']);
  });
});

describe('live', () => {
  /** A feed the test pushes events into by hand. */
  function manualFeed(): EventFeed & { push(event: StoredEvent): void } {
    const listeners = new Set<(event: StoredEvent) => void>();
    return {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async close() {},
      push(event) {
        for (const listener of listeners) listener(event);
      },
    };
  }

  function connectionOf(user: TestUser): LiveConnection & { messages: ServerMessage[] } {
    const messages: ServerMessage[] = [];
    return {
      actor: actorFor(user),
      credential: { kind: 'session', id: newId() },
      messages,
      send: (message) => messages.push(message),
      close() {},
      revalidate: async () => actorFor(user),
    };
  }

  test('sends a new notification to every connection of its recipient and to nobody else', async () => {
    const feed = manualFeed();
    const relay = createRelay({ db, feed });
    const memberTabs = [connectionOf(member), connectionOf(member)];
    const colleagueTab = connectionOf(colleague);
    for (const connection of [...memberTabs, colleagueTab]) relay.add(connection);

    const task = await newTask('Ao vivo');
    const id = await notify(member, task, 'mention');
    const [created] = await eventsOf(id);
    feed.push(created!);
    await relay.close();

    const expected = (await call('member', 'GET', '/notifications')).body.items[0];
    for (const tab of memberTabs) {
      expect(tab.messages).toEqual([{ op: 'notification', notification: expected }]);
    }
    expect(colleagueTab.messages).toEqual([]);
  });

  test('sends nothing when the recipient can no longer see the task', async () => {
    const feed = manualFeed();
    const relay = createRelay({ db, feed });
    const tab = connectionOf(member);
    relay.add(tab);

    const task = await newTask('Some antes');
    const id = await notify(member, task);
    await call('admin', 'DELETE', `/tasks/${task.number}`);
    const [created] = await eventsOf(id);
    feed.push(created!);
    await relay.close();

    expect(tab.messages).toEqual([]);
  });
});

describe('the API document', () => {
  test('lists the notification routes', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/notifications'] ?? {})).toEqual(['get']);
    expect(Object.keys(doc.paths['/api/v1/notifications/{id}/read'] ?? {})).toEqual(['post']);
    expect(Object.keys(doc.paths['/api/v1/notifications/read-all'] ?? {})).toEqual(['post']);
  });
});
