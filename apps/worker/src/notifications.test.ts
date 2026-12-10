// Delivery 1, task A6: the worker turns events into in-app notifications (spec §26).
//
// The data is made through the API (`app.inject`), as people make it; the handler is then given
// the events those requests wrote, one by one in `seq` order, the way the dispatcher would.
import { events, notifications, taskComments, taskTypes, users, type Db } from '@rr/db';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '@rr/api/src/test/helpers.js';
import type { StoredEvent } from '@rr/shared';
import { and, asc, eq, gt } from 'drizzle-orm';
import { createNotificationHandler } from './notifications.js';
import type { EventHandler } from './outbox.js';

const HANDLED_AT = new Date('2026-11-27T15:00:00.000Z');

let t: TestApp;
let app: TestApp['app'];
let db: Db;
let handler: EventHandler;

let admin: TestUser;
let manager: TestUser;
let member: TestUser;
let colleague: TestUser;
let reviewer: TestUser;
const cookies = {} as Record<'manager' | 'member' | 'colleague' | 'reviewer', string>;
type Who = keyof typeof cookies;

let board: any;
let projectId: string;
let doneId: string;
let abortedId: string;
let revisaoType: string;
/** The highest `seq` already given to the handler. */
let lastSeq = 0;

async function call(who: Who, method: 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.body === '' ? undefined : res.json();
}

const newTask = (who: Who, body: object) =>
  call(who, 'POST', '/tasks', { boardId: board.id, projectId, ...body });
const move = (who: Who, number: number, stageId: string) =>
  call(who, 'POST', `/tasks/${number}/move`, { stageId });
const comment = (who: Who, number: number, body: object) =>
  call(who, 'POST', `/tasks/${number}/comments`, body);
const follow = (who: Who, number: number, userId: string) =>
  call(who, 'POST', `/tasks/${number}/followers`, { userId });
const unfollow = (who: Who, number: number, userId: string) =>
  call(who, 'DELETE', `/tasks/${number}/followers/${userId}`);

/** The events written since the last call, in `seq` order. */
async function newEvents(): Promise<StoredEvent[]> {
  const rows = (await db
    .select()
    .from(events)
    .where(gt(events.seq, lastSeq))
    .orderBy(asc(events.seq))) as StoredEvent[];
  lastSeq = rows.at(-1)?.seq ?? lastSeq;
  return rows;
}

/** Gives the handler every event written since the last call, like the dispatcher does. */
async function dispatch(): Promise<StoredEvent[]> {
  const pending = await newEvents();
  for (const event of pending) await handler.handle(event);
  // The notification.created events the handler wrote are not given to it again here.
  await newEvents();
  return pending;
}

/** The person's notifications for that task, oldest first, as `{ kind, actorId, data }`. */
async function notificationsOf(user: TestUser, taskId: string) {
  const rows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, user.id), eq(notifications.taskId, taskId)))
    .orderBy(asc(notifications.id));
  return rows.map((row) => ({ kind: row.kind, actorId: row.actorId, data: row.data }));
}

/** A main task with one Revisão follow-up still to be created. */
async function chainedTask(who: Who, body: object = {}) {
  return newTask(who, { title: 'Principal', followups: [{ typeId: revisaoType }], ...body });
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  colleague = await createTestUser(db, admin, { role: 'member', name: 'Cora Colega' });
  reviewer = await createTestUser(db, admin, { role: 'member', name: 'Rui Revisor' });
  for (const [who, user] of Object.entries({ manager, member, colleague, reviewer })) {
    cookies[who as Who] = await loginAs(app, user);
  }

  board = await call('manager', 'POST', '/boards', { name: 'Produto' });
  for (const user of [member, colleague, reviewer]) {
    await call('manager', 'POST', `/boards/${board.id}/members`, { userId: user.id });
  }
  const done = await call('manager', 'POST', `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  doneId = done.id;
  const aborted = await call('manager', 'POST', `/boards/${board.id}/stages`, {
    name: 'Abortada',
    timeBehaviour: 'done',
    isAborted: true,
  });
  abortedId = aborted.id;
  const [type] = await db
    .insert(taskTypes)
    .values({ companyId: admin.companyId, name: 'Revisão', shortName: 'REV', isChainable: true })
    .returning();
  revisaoType = type!.id;

  projectId = await createTestProject(db, admin);

  handler = createNotificationHandler({ db, now: () => HANDLED_AT });
  await newEvents();
});

afterAll(async () => {
  await t.close();
});

describe('assigned', () => {
  test('notifies each person assigned to a task, but not the one who assigned themself', async () => {
    const task = await newTask('manager', {
      title: 'Atribuída',
      assigneeIds: [member.id, manager.id],
    });
    await dispatch();

    expect(await notificationsOf(member, task.id)).toEqual([
      { kind: 'assigned', actorId: manager.id, data: {} },
    ]);
    expect(await notificationsOf(manager, task.id)).toEqual([]);
  });

  test('notifies a person added to the assignees by an edit', async () => {
    const task = await newTask('manager', { title: 'Editada', assigneeIds: [member.id] });
    await dispatch();
    await call('manager', 'PATCH', `/tasks/${task.number}`, {
      assigneeIds: [member.id, colleague.id],
    });
    await dispatch();

    expect(await notificationsOf(member, task.id)).toHaveLength(1);
    expect(await notificationsOf(colleague, task.id)).toEqual([
      { kind: 'assigned', actorId: manager.id, data: {} },
    ]);
  });
});

describe('comment and mention', () => {
  test("notifies the task's assignees and its creator, never the comment's author", async () => {
    const task = await newTask('manager', {
      title: 'Comentada',
      assigneeIds: [member.id, colleague.id],
    });
    await dispatch();
    const posted = await comment('colleague', task.number, { body: 'Feito.' });
    await dispatch();

    const expected = [{ kind: 'comment', actorId: colleague.id, data: { commentId: posted.id } }];
    expect(await notificationsOf(manager, task.id)).toEqual(expected);
    expect((await notificationsOf(member, task.id)).slice(1)).toEqual(expected);
    expect(
      (await notificationsOf(colleague, task.id)).filter((n) => n.kind !== 'assigned'),
    ).toEqual([]);
  });

  test('a mention replaces the comment notification, and reaches people not on the task', async () => {
    const task = await newTask('manager', { title: 'Mencionada', assigneeIds: [colleague.id] });
    await dispatch();
    const posted = await comment('member', task.number, {
      body: '@Gabi @Rui vejam',
      mentions: [manager.id, reviewer.id],
    });
    await dispatch();

    const mention = { kind: 'mention', actorId: member.id, data: { commentId: posted.id } };
    expect(await notificationsOf(manager, task.id)).toEqual([mention]);
    expect(await notificationsOf(reviewer, task.id)).toEqual([mention]);
    expect((await notificationsOf(colleague, task.id)).map((n) => n.kind)).toEqual([
      'assigned',
      'comment',
    ]);
  });

  test("a comment copied to the main task notifies the main task's people, each person once", async () => {
    const main = await chainedTask('manager', { assigneeIds: [colleague.id] });
    await move('manager', main.number, doneId);
    const followup = await call(
      'manager',
      'POST',
      `/followups/${main.chain.followups[0].id}/create`,
    );
    await dispatch();

    // The manager created both tasks; the colleague is on the main task and is mentioned too.
    const posted = await comment('member', followup.number, {
      body: 'Vale para a principal',
      mentions: [colleague.id],
      alsoOnMain: true,
    });
    await dispatch();

    expect(await notificationsOf(manager, followup.id)).toEqual([
      { kind: 'comment', actorId: member.id, data: { commentId: posted.id } },
    ]);
    expect(await notificationsOf(manager, main.id)).toEqual([]);
    expect(await notificationsOf(colleague, followup.id)).toEqual([
      { kind: 'mention', actorId: member.id, data: { commentId: posted.id } },
    ]);
    expect((await notificationsOf(colleague, main.id)).map((n) => n.kind)).toEqual(['assigned']);
  });

  test('the copy alone notifies main-task people who are not on the follow-up', async () => {
    const main = await chainedTask('colleague');
    await move('colleague', main.number, doneId);
    const followup = await call(
      'manager',
      'POST',
      `/followups/${main.chain.followups[0].id}/create`,
    );
    await dispatch();

    const posted = await comment('member', followup.number, { body: 'Cópia', alsoOnMain: true });
    await dispatch();

    const [copy] = await db
      .select({ id: taskComments.id })
      .from(taskComments)
      .where(eq(taskComments.copyOfCommentId, posted.id));
    expect(await notificationsOf(colleague, main.id)).toEqual([
      { kind: 'comment', actorId: member.id, data: { commentId: copy!.id } },
    ]);
    expect(await notificationsOf(colleague, followup.id)).toEqual([]);
  });
});

describe('followup_pending', () => {
  test('a delivery with a follow-up waiting tells the person who delivered it', async () => {
    const main = await chainedTask('manager');
    await dispatch();
    await move('member', main.number, doneId);
    await dispatch();

    expect(await notificationsOf(member, main.id)).toEqual([
      {
        kind: 'followup_pending',
        actorId: null,
        data: { followupId: main.chain.followups[0].id },
      },
    ]);
    expect(await notificationsOf(manager, main.id)).toEqual([]);
  });

  test('a delivery with nothing waiting, or a move that is no delivery, notifies nobody', async () => {
    const plain = await newTask('manager', { title: 'Sem cadeia' });
    await move('member', plain.number, doneId);
    const main = await chainedTask('manager');
    await move('member', main.number, board.stages[0].id);
    await dispatch();

    expect(await notificationsOf(member, plain.id)).toEqual([]);
    expect(await notificationsOf(member, main.id)).toEqual([]);
  });

  test('a move into an aborted stage notifies nobody, with the follow-up still waiting', async () => {
    const main = await chainedTask('manager');
    await move('member', main.number, abortedId);
    await dispatch();

    expect(await notificationsOf(member, main.id)).toEqual([]);
  });

  test('nothing is waiting once the follow-up was created before the event was handled', async () => {
    const main = await chainedTask('manager');
    await move('member', main.number, doneId);
    await call('member', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    await dispatch();

    expect(await notificationsOf(member, main.id)).toEqual([]);
  });
});

describe('follower_added', () => {
  test('notifies the person someone else added as a follower', async () => {
    const task = await newTask('manager', { title: 'Seguida' });
    await dispatch();
    await follow('manager', task.number, reviewer.id);
    await dispatch();

    expect(await notificationsOf(reviewer, task.id)).toEqual([
      { kind: 'follower_added', actorId: manager.id, data: {} },
    ]);
  });

  test('following a task yourself notifies nobody', async () => {
    const task = await newTask('manager', { title: 'Sigo eu' });
    await dispatch();
    await follow('colleague', task.number, colleague.id);
    await dispatch();

    expect(await notificationsOf(colleague, task.id)).toEqual([]);
  });

  test('a follower who is no longer active by the time the event is handled is not told', async () => {
    const leaving = await createTestUser(db, admin, { role: 'member', name: 'Lia Saindo' });
    const task = await newTask('manager', { title: 'Seguida por quem sai' });
    await dispatch();
    await follow('manager', task.number, leaving.id);
    await db.update(users).set({ isActive: false }).where(eq(users.id, leaving.id));
    await dispatch();

    expect(await notificationsOf(leaving, task.id)).toEqual([]);
  });

  test('a follower taken off before the event is handled is not told', async () => {
    const task = await newTask('manager', { title: 'Seguida e largada' });
    await dispatch();
    await follow('manager', task.number, reviewer.id);
    await unfollow('manager', task.number, reviewer.id);
    await dispatch();

    expect(await notificationsOf(reviewer, task.id)).toEqual([]);
  });

  test('taking a follower off notifies nobody', async () => {
    const task = await newTask('manager', { title: 'Largada' });
    await follow('manager', task.number, member.id);
    await dispatch();
    const before = await notificationsOf(member, task.id);
    await unfollow('manager', task.number, member.id);
    await dispatch();

    expect(await notificationsOf(member, task.id)).toEqual(before);
  });
});

describe('shared', () => {
  const share = (who: Who, number: number, body: object) =>
    call(who, 'POST', `/tasks/${number}/shares`, body);

  test('tells the person a task was shared with, with the sender’s note', async () => {
    const task = await newTask('manager', { title: 'Compartilhada' });
    await dispatch();
    await share('manager', task.number, { userIds: [reviewer.id], note: 'Olha isso' });
    await dispatch();

    expect(await notificationsOf(reviewer, task.id)).toEqual([
      { kind: 'shared', actorId: manager.id, data: { note: 'Olha isso' } },
    ]);
  });

  test('a share without a note tells them with no note', async () => {
    const task = await newTask('manager', { title: 'Compartilhada sem recado' });
    await dispatch();
    await share('manager', task.number, { userIds: [colleague.id] });
    await dispatch();

    expect(await notificationsOf(colleague, task.id)).toEqual([
      { kind: 'shared', actorId: manager.id, data: {} },
    ]);
  });

  test('someone the share made a follower hears of the share only, not of following', async () => {
    const outsider = await createTestUser(db, admin, { role: 'member', name: 'Otto Fora' });
    const task = await newTask('manager', { title: 'Compartilhada para fora' });
    await dispatch();
    await share('manager', task.number, { userIds: [outsider.id], addAsFollowers: true });
    await dispatch();

    expect(await notificationsOf(outsider, task.id)).toEqual([
      { kind: 'shared', actorId: manager.id, data: {} },
    ]);
  });

  test('a receiver no longer active when the event is handled is not told', async () => {
    const leaving = await createTestUser(db, admin, { role: 'member', name: 'Lia Saindo 2' });
    await call('manager', 'POST', `/boards/${board.id}/members`, { userId: leaving.id });
    const task = await newTask('manager', { title: 'Compartilhada com quem sai' });
    await dispatch();
    await share('manager', task.number, { userIds: [leaving.id] });
    await db.update(users).set({ isActive: false }).where(eq(users.id, leaving.id));
    await dispatch();

    expect(await notificationsOf(leaving, task.id)).toEqual([]);
  });
});

describe('urgent', () => {
  const edit = (who: Who, number: number, changes: object) =>
    call(who, 'PATCH', `/tasks/${number}`, changes);

  test('marking a task urgent notifies its assignees and creator, never the one who marked it', async () => {
    const task = await newTask('manager', {
      title: 'Ficou urgente',
      assigneeIds: [member.id, colleague.id],
    });
    await dispatch();
    await edit('colleague', task.number, { isUrgent: true });
    await dispatch();

    const expected = [{ kind: 'urgent', actorId: colleague.id, data: {} }];
    expect(await notificationsOf(manager, task.id)).toEqual(expected);
    expect((await notificationsOf(member, task.id)).slice(1)).toEqual(expected);
    expect(
      (await notificationsOf(colleague, task.id)).filter((n) => n.kind !== 'assigned'),
    ).toEqual([]);
  });

  test('taking the urgency off, or another edit of an urgent task, notifies nobody', async () => {
    const task = await newTask('manager', {
      title: 'Já urgente',
      isUrgent: true,
      assigneeIds: [member.id],
    });
    await dispatch();
    await edit('colleague', task.number, { title: 'Já urgente, renomeada' });
    await edit('colleague', task.number, { isUrgent: false });
    await dispatch();

    expect((await notificationsOf(member, task.id)).map((n) => n.kind)).toEqual(['assigned']);
    expect(await notificationsOf(manager, task.id)).toEqual([]);
  });

  test('a task no longer urgent by the time the event is handled notifies nobody', async () => {
    const task = await newTask('manager', { title: 'Urgente por um instante' });
    await dispatch();
    await edit('colleague', task.number, { isUrgent: true });
    await edit('colleague', task.number, { isUrgent: false });
    await dispatch();

    expect(await notificationsOf(manager, task.id)).toEqual([]);
  });
});

describe('delivery', () => {
  test('handling the same event twice adds no second notification and no second event', async () => {
    const task = await newTask('manager', { title: 'Duas vezes', assigneeIds: [member.id] });
    const written = await dispatch();
    const assigned = written.find((event) => event.type === 'task.assigned')!;

    await handler.handle(assigned);
    await handler.handle(assigned);

    expect(await notificationsOf(member, task.id)).toHaveLength(1);
    expect(await newEvents()).toEqual([]);
  });

  test('writes one notification.created per notification, as the system, caused by the event', async () => {
    const task = await newTask('manager', { title: 'Com evento', assigneeIds: [member.id] });
    const written = await newEvents();
    for (const event of written) await handler.handle(event);
    const assigned = written.find((event) => event.type === 'task.assigned')!;

    const [row] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, member.id), eq(notifications.taskId, task.id)));
    const created = (await newEvents()) as StoredEvent[];
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      type: 'notification.created',
      entityType: 'notification',
      entityId: row!.id,
      actorType: 'system',
      causationId: assigned.id,
      occurredAt: HANDLED_AT,
      payload: {
        after: {
          userId: member.id,
          kind: 'assigned',
          taskId: task.id,
          actorId: manager.id,
          sourceEventId: assigned.id,
          data: {},
        },
      },
    });
    expect(row!.createdAt).toEqual(HANDLED_AT);
    expect(row!.readAt).toBeNull();
  });

  test('events it has no rule for notify nobody', async () => {
    await call('manager', 'POST', '/clients', { name: 'Cliente sem aviso' });
    const before = await db.select().from(notifications);
    await dispatch();
    expect(await db.select().from(notifications)).toEqual(before);
  });
});
