// Durable retries use an injected clock and fake transport; visibility uses the real API projection.
import { events, taskTypes, users, webhookDeliveries, webhooks } from '@rr/db';
import { and, desc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { multipart } from '@rr/api/src/test/api-sweep/world.js';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '@rr/api/src/test/helpers.js';
import { createWebhookProjector } from '@rr/api/src/webhooks/project-entity.js';
import { createWebhookHandler, deliverNextWebhook } from './webhooks.js';
import {
  BOARD_ACTION_PERMISSIONS,
  permissionKeyList,
  WEBHOOK_EVENT_TYPES,
  type BoardDetailResponse,
  type EventType,
  type PermissionKey,
  type PermissionReach,
  type StoredEvent,
  type TaskResponse,
} from '@rr/shared';
import { systemActor } from '@rr/api/src/commands/companies.js';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import {
  claimWebhookDelivery,
  finishWebhookAttempt,
} from '@rr/api/src/commands/webhook-deliveries.js';

let t: TestApp;
let cookie: string;
let memberId: string;
let project: ReturnType<typeof createWebhookProjector>;
beforeEach(async () => {
  t = await buildTestApp();
  const { admin, member } = await seedCompany(t.db);
  memberId = member.id;
  cookie = await loginAs(t.app, admin);
  project = createWebhookProjector({ db: t.db, config: t.config, now: t.clock.now });
});
afterEach(async () => {
  await project.close();
  await t.close();
});

async function api(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  const response = await t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
  expect(response.statusCode).toBeLessThan(300);
  return response.statusCode === 204 ? null : response.json();
}
async function fixture(visible = true, lowerCaseOwner = false) {
  const bot = await api('POST', '/integrations/bots', { name: 'Webhook reader' });
  const board = await api('POST', '/boards', {
    name: 'Webhook board',
    memberIds: visible ? [bot.id] : [],
  });
  const hook = await api('POST', '/integrations/webhooks', {
    name: 'Task updates',
    url: 'https://receiver.example/hook',
    botUserId: lowerCaseOwner ? bot.id.toLowerCase() : bot.id,
    eventTypes: ['task.created', 'task.updated'],
  });
  const customer = await api('POST', '/clients', { name: 'Webhook client' });
  const taskProject = await api('POST', '/projects', {
    clientId: customer.id,
    name: 'Webhook project',
  });
  t.clock.advance(1);
  const task = await api('POST', '/tasks', {
    boardId: board.id,
    projectId: taskProject.id,
    title: 'Webhook task',
    description: '<p>Descrição visível ao bot.</p>',
  });
  const [event] = await t.db
    .select()
    .from(events)
    .where(and(eq(events.entityId, task.id), eq(events.type, 'task.created')));
  return { bot, board, hook, customer, taskProject, task, event: event as StoredEvent };
}
async function delivery() {
  return (await t.db.select().from(webhookDeliveries))[0]!;
}

test('replayed outbox events enqueue once and successful delivery uses the bot API representation', async () => {
  const f = await fixture();
  const handler = createWebhookHandler({ db: t.db, now: t.clock.now });
  await handler.handle(f.event);
  await handler.handle(f.event);
  expect(await t.db.select().from(webhookDeliveries)).toHaveLength(1);
  const bodies: string[] = [];
  const options = {
    db: t.db,
    config: t.config,
    project: project.read,
    now: t.clock.now,
    send: async (input: { body: string }) => {
      bodies.push(input.body);
      return { statusCode: 204 };
    },
  };
  expect(await deliverNextWebhook(options)).toBe(true);
  expect(await deliverNextWebhook(options)).toBe(false);
  expect((await delivery()).status).toBe('succeeded');
  expect(bodies).toHaveLength(1);
  const payload = JSON.parse(bodies[0]!);
  expect(payload).toMatchObject({
    eventId: f.event.id,
    type: 'task.created',
    entityId: f.task.id,
    entity: { number: f.task.number, title: f.task.title },
  });
  expect(bodies[0]!.includes(f.bot.credentials.userToken)).toBe(false);
  expect(bodies[0]!.includes(f.hook.signingSecret)).toBe(false);
});

test('a file the Runrun.it import brings in is sent to no webhook; one a person adds is', async () => {
  const f = await fixture();
  const file = { ...f.event, type: 'attachment.created', entityType: 'attachment' } as StoredEvent;
  const handler = createWebhookHandler({ db: t.db, now: t.clock.now });

  await handler.handle({ ...file, actorType: 'importer' });
  expect(await t.db.select().from(webhookDeliveries)).toHaveLength(0);

  await handler.handle(file);
  expect(await t.db.select().from(webhookDeliveries)).toHaveLength(1);
});

test('six failures spread over about a day; manual retry preserves lifetime attempts', async () => {
  const f = await fixture();
  await createWebhookHandler({ db: t.db, now: t.clock.now }).handle(f.event);
  let calls = 0;
  const start = t.clock.now().getTime();
  for (let attempt = 1; attempt <= 6; attempt++) {
    expect(
      await deliverNextWebhook({
        db: t.db,
        config: t.config,
        project: project.read,
        now: t.clock.now,
        send: async () => {
          calls++;
          return { statusCode: 503 };
        },
      }),
    ).toBe(true);
    const row = await delivery();
    expect(row.attempts).toBe(attempt);
    if (attempt < 6) {
      expect(row.status).toBe('queued');
      t.clock.advance(Math.max(0, row.nextAttemptAt.getTime() - t.clock.now().getTime()));
    }
  }
  const failed = await delivery();
  expect(failed.status).toBe('failed');
  expect(calls).toBe(6);
  expect(t.clock.now().getTime() - start).toBeGreaterThan(23 * 3600_000);
  expect(t.clock.now().getTime() - start).toBeLessThan(25 * 3600_000);
  await api('POST', `/integrations/webhooks/${f.hook.id}/deliveries/${failed.id}/retry`, {});
  expect((await delivery()).attempts).toBe(6);
  expect(
    await deliverNextWebhook({
      db: t.db,
      config: t.config,
      project: project.read,
      now: t.clock.now,
      send: async () => ({ statusCode: 204 }),
    }),
  ).toBe(true);
  expect(await delivery()).toMatchObject({ status: 'succeeded', attempts: 7, cycleAttempts: 1 });
});

test('an invisible event is never sent', async () => {
  const f = await fixture(false);
  await createWebhookHandler({ db: t.db, now: t.clock.now }).handle(f.event);
  let calls = 0;
  const send = async () => {
    calls++;
    return { statusCode: 204 };
  };
  await deliverNextWebhook({
    db: t.db,
    config: t.config,
    project: project.read,
    now: t.clock.now,
    send,
  });
  expect(calls).toBe(0);
  expect((await delivery()).status).toBe('skipped');
});

test('losing board access while an event is queued prevents delivery', async () => {
  const f = await fixture();
  await createWebhookHandler({ db: t.db, now: t.clock.now }).handle(f.event);
  await api('DELETE', `/boards/${f.board.id}/members/${f.bot.id}`);
  let calls = 0;
  await deliverNextWebhook({
    db: t.db,
    config: t.config,
    project: project.read,
    now: t.clock.now,
    send: async () => {
      calls++;
      return { statusCode: 204 };
    },
  });
  expect(calls).toBe(0);
  expect((await delivery()).status).toBe('skipped');
});

test('deactivating the owning bot after enqueue prevents delivery', async () => {
  const f = await fixture();
  await createWebhookHandler({ db: t.db, now: t.clock.now }).handle(f.event);
  await api('DELETE', `/integrations/bots/${f.bot.id}`);
  let calls = 0;
  await deliverNextWebhook({
    db: t.db,
    config: t.config,
    project: project.read,
    now: t.clock.now,
    send: async () => {
      calls++;
      return { statusCode: 204 };
    },
  });
  expect(calls).toBe(0);
  expect((await delivery()).status).toBe('skipped');
  expect(
    (await t.db.select({ active: users.isActive }).from(users).where(eq(users.id, f.bot.id)))[0]!
      .active,
  ).toBe(false);
});

test('concurrent claims give one lease and a stale worker cannot finish a recovered delivery', async () => {
  const f = await fixture();
  await createWebhookHandler({ db: t.db, now: t.clock.now }).handle(f.event);
  const context = () => ({ actor: systemActor(f.event.companyId), now: t.clock.now() });
  const claims = await Promise.all([
    executeCommand(t.db, context(), claimWebhookDelivery, {}),
    executeCommand(t.db, context(), claimWebhookDelivery, {}),
  ]);
  const claimed = claims.map((claim) => claim.result).filter((claim) => claim !== null);
  expect(claimed).toHaveLength(1);
  const first = claimed[0]!;
  t.clock.advance(31_000);
  const second = (await executeCommand(t.db, context(), claimWebhookDelivery, {})).result!;
  expect(second.attemptToken).not.toBe(first.attemptToken);
  const finish = (attemptToken: string) =>
    executeCommand(t.db, context(), finishWebhookAttempt, {
      id: first.id,
      attemptToken,
      status: 'succeeded',
      nextAttemptAt: t.clock.now(),
      lastStatusCode: 204,
      lastError: null,
    });
  expect((await finish(first.attemptToken)).result).toBe(false);
  expect((await finish(second.attemptToken)).result).toBe(true);
  expect((await delivery()).attempts).toBe(2);
});

test('case-insensitive bot ids in webhook requests still project the owning bot', async () => {
  const f = await fixture(true, true);
  await createWebhookHandler({ db: t.db, now: t.clock.now }).handle(f.event);
  let sent = 0;
  await deliverNextWebhook({
    db: t.db,
    config: t.config,
    project: project.read,
    now: t.clock.now,
    send: async () => {
      sent += 1;
      return { statusCode: 204 };
    },
  });
  expect(sent).toBe(1);
  expect((await delivery()).status).toBe('succeeded');
  const updated = await t.app.inject({
    method: 'PATCH',
    url: `/api/v1/integrations/webhooks/${f.hook.id}`,
    headers: { cookie },
    payload: { botUserId: f.bot.id.toLowerCase() },
  });
  expect(updated.statusCode).toBe(200);
  expect(updated.json().botUserId).toBe(f.bot.id);
});

// A delivery may wait for hours, through every retry. What it carries is read when it is sent, as
// the bot is then: a profile swapped or narrowed meanwhile, or a board lost, bounds the body.
describe('what a bot may no longer do or see is not in a delivery that was waiting', () => {
  type Reaches = Partial<Record<PermissionKey, PermissionReach>>;

  /** The last event of this type on this entity, as the outbox hands it to the handler. */
  async function eventOf(type: EventType, entityId: string): Promise<StoredEvent> {
    const [event] = await t.db
      .select()
      .from(events)
      .where(and(eq(events.entityId, entityId), eq(events.type, type)))
      .orderBy(desc(events.seq))
      .limit(1);
    expect(event, type).toBeDefined();
    return event as StoredEvent;
  }

  const enqueue = (event: StoredEvent) =>
    createWebhookHandler({ db: t.db, now: t.clock.now }).handle(event);

  /** One attempt at the waiting delivery, with the bodies sent to a receiver that answers this. */
  async function attempt(statusCode = 204) {
    const sent: any[] = [];
    await deliverNextWebhook({
      db: t.db,
      config: t.config,
      project: project.read,
      now: t.clock.now,
      send: async ({ body }) => {
        sent.push(JSON.parse(body));
        return { statusCode };
      },
    });
    const { status, lastError } = await delivery();
    return { sent, status, lastError };
  }
  const NOT_SENT = { sent: [], status: 'skipped', lastError: 'not_visible' };

  /** A profile with these switches on, each as wide as it goes unless `reaches` says otherwise. */
  async function newProfile(
    name: string,
    grants: readonly PermissionKey[],
    reaches: Reaches = {},
  ): Promise<string> {
    return (await api('POST', '/permission-profiles', { name, grants, reaches })).id;
  }
  /** Vincular perfis is how a bot changes profile: Usuários does not list bots. */
  const putOn = (profileId: string, botId: string) =>
    api('PUT', `/permission-profiles/${profileId}/people`, { userIds: [botId] });
  /** Puts the bot on a profile with every switch off. */
  const takeEverySwitch = async (f: { bot: { id: string } }) =>
    putOn(await newProfile('Nada', []), f.bot.id);
  const leaveBoard = (f: { board: { id: string }; bot: { id: string } }) =>
    api('DELETE', `/boards/${f.board.id}/members/${f.bot.id}`);
  async function builtInProfile(role: 'admin' | 'guest'): Promise<string> {
    const { items } = await api('GET', '/permission-profiles');
    return items.find((profile: { builtInRole: string }) => profile.builtInRole === role).id;
  }

  /**
   * `fixture` with a webhook for every event, the bot on a profile with every switch at its
   * widest, and a task with a person on it, a step planned for that person and time logged.
   */
  async function waitingFixture() {
    const f = await fixture();
    await api('PATCH', `/integrations/webhooks/${f.hook.id}`, { eventTypes: WEBHOOK_EVENT_TYPES });
    const profileId = await newProfile('Tudo', permissionKeyList);
    await putOn(profileId, f.bot.id);
    await api('POST', `/boards/${f.board.id}/members`, { userId: memberId });
    // No route marks a type chainable (the importer does).
    const [stepType] = await t.db
      .insert(taskTypes)
      .values({ companyId: f.event.companyId, name: 'Revisar', isChainable: true })
      .returning();
    const task = await api('POST', '/tasks', {
      boardId: f.board.id,
      projectId: f.taskProject.id,
      title: 'Tarefa com gente',
      assigneeIds: [memberId],
      followups: [{ typeId: stepType!.id }],
      followupDetails: [
        { typeId: stepType!.id, maxDurationMinutes: null, plannedAssigneeId: memberId },
      ],
    });
    await api('POST', `/tasks/${task.number}/time-entries`, {
      workedOn: '2026-11-10',
      durationSeconds: 3600,
      userId: memberId,
    });
    return { ...f, task, profileId, created: await eventOf('task.created', task.id) };
  }
  type Waiting = Awaited<ReturnType<typeof waitingFixture>>;

  /** One event of each kind of entity a webhook delivers, by the change that makes it. */
  const changes: Record<string, (f: Waiting) => Promise<StoredEvent>> = {
    task: async (f) => f.created,
    comment: async (f) => {
      const comment = await api('POST', `/tasks/${f.task.number}/comments`, { body: 'Pronto' });
      return eventOf('comment.created', comment.id);
    },
    attachment: async (f) => {
      const file = { name: 'nota.txt', type: 'text/plain', data: 'conteúdo' };
      const { body, contentType } = await multipart('file', file);
      const response = await t.app.inject({
        method: 'POST',
        url: `/api/v1/tasks/${f.task.number}/attachments`,
        headers: { cookie, 'content-type': contentType },
        payload: body,
      });
      expect(response.statusCode, response.body).toBe(201);
      return eventOf('attachment.created', response.json().id);
    },
    board: async (f) => {
      await api('PATCH', `/boards/${f.board.id}`, { name: 'Quadro renomeado' });
      return eventOf('board.updated', f.board.id);
    },
    project: async (f) => {
      await api('PATCH', `/projects/${f.taskProject.id}`, { name: 'Projeto renomeado' });
      return eventOf('project.updated', f.taskProject.id);
    },
    client: async (f) => {
      await api('PATCH', `/clients/${f.customer.id}`, { name: 'Cliente renomeado' });
      return eventOf('client.updated', f.customer.id);
    },
  };

  /** The fields of two bodies that differ, list positions left out: `assignees.canUnassign`. */
  function differingFields(left: unknown, right: unknown, path = ''): string[] {
    const isBranch = (value: unknown) => typeof value === 'object' && value !== null;
    if (!isBranch(left) || !isBranch(right)) return Object.is(left, right) ? [] : [path];
    const [a, b] = [left as Record<string, unknown>, right as Record<string, unknown>];
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => {
      if (!Array.isArray(left))
        return differingFields(a[key], b[key], path ? `${path}.${key}` : key);
      return differingFields(a[key], b[key], path);
    });
    return [...new Set(fields)].sort();
  }

  /** The fields of a task's body that say what its reader may do. */
  const rightsIn = (task: TaskResponse) => ({
    canEdit: task.canEdit,
    canDelete: task.canDelete,
    assignee: task.assignees[0]!.canUnassign,
    planned: task.chain.followups[0]!.plannedAssignee!.canUnassign,
  });
  const EVERY_RIGHT = { canEdit: true, canDelete: true, assignee: true, planned: true };
  const NO_RIGHT = { canEdit: false, canDelete: false, assignee: false, planned: false };
  /** What a task's body would say if it were sent now: the starting point each test checks. */
  const rightsNow = async (f: Waiting) =>
    rightsIn((await project.read(f.created, f.bot.id))!.entity as TaskResponse);

  /** The same for a board's body: its switches, and the tasks hinted at to who edits stages. */
  const boardRightsIn = (board: BoardDetailResponse) => ({
    actions: board.allowedBoardActions,
    hintsAtTasks: board.stages.some((stage) => stage.hasTasks !== undefined),
  });

  /** A board event waiting for a bot that has every board action on the board. */
  async function waitingBoardEvent() {
    const f = await waitingFixture();
    const event = await changes.board!(f);
    await enqueue(event);
    const now = boardRightsIn((await project.read(event, f.bot.id))!.entity as BoardDetailResponse);
    expect(now).toEqual({ actions: [...BOARD_ACTION_PERMISSIONS], hintsAtTasks: true });
    return f;
  }

  test('these are the fields of each body that depend on the switches, and no other', async () => {
    const f = await waitingFixture();
    const waiting: [string, StoredEvent][] = [];
    for (const [kind, change] of Object.entries(changes)) waiting.push([kind, await change(f)]);
    const bodies = async () => {
      const entities: unknown[] = [];
      for (const [, event] of waiting) entities.push((await project.read(event, f.bot.id))!.entity);
      return entities;
    };

    const withEverySwitch = await bodies();
    await takeEverySwitch(f);
    const withNone = await bodies();

    const fields = waiting.map(([kind], index) => [
      kind,
      differingFields(withEverySwitch[index], withNone[index]),
    ]);
    expect(Object.fromEntries(fields)).toEqual({
      task: [
        'assignees.canUnassign',
        'canDelete',
        'canEdit',
        'chain.followups.plannedAssignee.canUnassign',
      ],
      comment: [],
      attachment: [],
      board: ['allowedBoardActions', 'stages.hasTasks'],
      // Its worked time is everyone's on the tasks the bot sees, with or without Ver horas.
      project: [],
      client: [],
    });
  });

  test('a profile swapped for one that allows nothing: the body says the new rights', async () => {
    const f = await waitingFixture();
    await enqueue(f.created);
    expect(await rightsNow(f)).toEqual(EVERY_RIGHT);

    await takeEverySwitch(f);

    const { sent, status } = await attempt();
    expect(status).toBe('succeeded');
    expect(rightsIn(sent[0].entity)).toEqual(NO_RIGHT);
  });

  test('a profile swapped for one that allows more: the body says the new rights too', async () => {
    const f = await waitingFixture();
    await takeEverySwitch(f);
    await enqueue(f.created);
    expect(await rightsNow(f)).toEqual(NO_RIGHT);

    await putOn(f.profileId, f.bot.id);

    expect(rightsIn((await attempt()).sent[0].entity)).toEqual(EVERY_RIGHT);
  });

  test('a board event after a swap: no board action, and no hint at its tasks', async () => {
    const f = await waitingBoardEvent();

    await takeEverySwitch(f);

    expect(boardRightsIn((await attempt()).sent[0].entity)).toEqual({
      actions: [],
      hintsAtTasks: false,
    });
  });

  describe('a bot taken off Administrador, on no board of its own', () => {
    /** It sees the whole company until it is put on a profile that sees nothing more. */
    async function administratorBot() {
      const f = await waitingFixture();
      await leaveBoard(f);
      await putOn(await builtInProfile('admin'), f.bot.id);
      return f;
    }

    test('a waiting task event is not sent', async () => {
      const f = await administratorBot();
      await enqueue(f.created);
      expect(await project.read(f.created, f.bot.id)).not.toBeNull();

      await putOn(f.profileId, f.bot.id);

      expect(await attempt()).toEqual(NOT_SENT);
    });

    test('a waiting project event counts none of the tasks it lost sight of', async () => {
      const f = await administratorBot();
      const event = await changes.project!(f);
      await enqueue(event);
      expect((await project.read(event, f.bot.id))!.entity).toMatchObject({
        taskCount: 2,
        workedSeconds: 3600,
      });

      await putOn(f.profileId, f.bot.id);

      expect((await attempt()).sent[0].entity).toMatchObject({
        taskCount: 0,
        workedSeconds: 0,
        people: [],
      });
    });
  });

  // A bot creates no task, is assigned to none and is in no team: short of "todas", a reach
  // leaves it nothing, as switching the key off does.
  test.each(['team', 'own', 'off'] as const)(
    'the same profile narrowed to %s: the body says the new rights',
    async (setting) => {
      const f = await waitingFixture();
      await enqueue(f.created);
      expect(await rightsNow(f)).toEqual(EVERY_RIGHT);

      const narrowed: PermissionKey[] = ['tasks.edit', 'tasks.delete', 'tasks.assign'];
      await api(
        'PATCH',
        `/permission-profiles/${f.profileId}`,
        setting === 'off'
          ? { grants: permissionKeyList.filter((key) => !narrowed.includes(key)) }
          : { reaches: Object.fromEntries(narrowed.map((key) => [key, setting])) },
      );

      const { sent, status } = await attempt();
      expect(status).toBe('succeeded');
      expect(rightsIn(sent[0].entity)).toEqual(NO_RIGHT);
    },
  );

  test.each([
    ['tasks.edit', { canEdit: false }],
    ['tasks.delete', { canDelete: false }],
    ['tasks.assign', { assignee: false, planned: false }],
  ] as const)('narrowing %s alone takes only its own rights out', async (key, lost) => {
    const f = await waitingFixture();
    await enqueue(f.created);
    expect(await rightsNow(f)).toEqual(EVERY_RIGHT);

    await api('PATCH', `/permission-profiles/${f.profileId}`, { reaches: { [key]: 'team' } });

    expect(rightsIn((await attempt()).sent[0].entity)).toEqual({ ...EVERY_RIGHT, ...lost });
  });

  test('a board line narrowed to the boards it administers: gone from the body', async () => {
    const f = await waitingBoardEvent();

    await api('PATCH', `/permission-profiles/${f.profileId}`, {
      reaches: { 'boards.edit_stages': 'administered' },
    });

    expect(boardRightsIn((await attempt()).sent[0].entity)).toEqual({
      actions: BOARD_ACTION_PERMISSIONS.filter((key) => key !== 'boards.edit_stages'),
      hintsAtTasks: false,
    });
  });

  describe('a retry', () => {
    /** The first attempt, refused by the receiver, and the clock at the second. */
    async function refusedOnce() {
      const f = await waitingFixture();
      await enqueue(f.created);
      const first = await attempt(503);
      expect(first).toMatchObject({ status: 'queued', lastError: 'http_status' });
      expect(rightsIn(first.sent[0].entity)).toEqual(EVERY_RIGHT);
      t.clock.advance(60_000);
      return f;
    }

    test('after a swap carries the new rights, not the first body', async () => {
      const f = await refusedOnce();
      await takeEverySwitch(f);
      const second = await attempt();
      expect(second.status).toBe('succeeded');
      expect(rightsIn(second.sent[0].entity)).toEqual(NO_RIGHT);
    });

    test('after a reach was narrowed carries the new rights, not the first body', async () => {
      const f = await refusedOnce();
      await api('PATCH', `/permission-profiles/${f.profileId}`, {
        reaches: { 'tasks.edit': 'team', 'tasks.assign': 'own' },
      });
      expect(rightsIn((await attempt()).sent[0].entity)).toEqual({ ...NO_RIGHT, canDelete: true });
    });

    test('after the bot left the board is skipped', async () => {
      const f = await refusedOnce();
      await leaveBoard(f);
      expect(await attempt()).toEqual(NOT_SENT);
    });
  });

  const becomeGuest = async (f: Waiting) => putOn(await builtInProfile('guest'), f.bot.id);
  test.each<[kind: string, how: string, lose: (f: Waiting) => Promise<unknown>]>([
    ['comment', 'left the board', leaveBoard],
    ['attachment', 'left the board', leaveBoard],
    ['board', 'left the board', leaveBoard],
    ['client', 'became a guest', becomeGuest],
    // Open to everyone, so being a guest is what hides it: with every switch off but no guest, the
    // bot still reads it (the test of the fields that depend on the switches).
    ['project', 'became a guest', becomeGuest],
  ])('a waiting %s event is not sent once the bot %s', async (kind, _how, lose) => {
    const f = await waitingFixture();
    const event = await changes[kind]!(f);
    await enqueue(event);
    expect(await project.read(event, f.bot.id)).not.toBeNull();

    await lose(f);

    expect(await attempt()).toEqual(NOT_SENT);
  });

  test('a waiting event of a project for chosen people is not sent once the bot lost Clientes e projetos', async () => {
    const f = await waitingFixture();
    await api('PATCH', `/projects/${f.taskProject.id}`, { isVisibleToEveryone: false });
    const event = await changes.project!(f);
    await enqueue(event);
    expect(await project.read(event, f.bot.id)).not.toBeNull();

    await api('PATCH', `/permission-profiles/${f.profileId}`, {
      grants: permissionKeyList.filter((key) => key !== 'lists.clients_and_projects'),
    });

    expect(await attempt()).toEqual(NOT_SENT);
  });

  test('a task made from one on a board the bot left meanwhile no longer names it', async () => {
    const f = await waitingFixture();
    const otherBoard = await api('POST', '/boards', {
      name: 'Quadro de origem',
      memberIds: [f.bot.id],
    });
    const source = await api('POST', '/tasks', {
      boardId: otherBoard.id,
      projectId: f.taskProject.id,
      title: 'Tarefa de origem',
    });
    const made = await api('POST', '/tasks', {
      boardId: f.board.id,
      projectId: f.taskProject.id,
      title: 'Feita a partir dela',
      createdFromNumber: source.number,
    });
    const event = await eventOf('task.created', made.id);
    await enqueue(event);
    const now = (await project.read(event, f.bot.id))!.entity as TaskResponse;
    expect(now.createdFrom).toEqual({ number: source.number });

    await leaveBoard({ board: otherBoard, bot: f.bot });

    const { sent, status } = await attempt();
    expect(status).toBe('succeeded');
    expect(sent[0].entity).toMatchObject({ number: made.number, createdFrom: null });
  });

  describe('notices of something deleted', () => {
    /** Deletes one of each kind of thing on the board, and gives the notice of it. */
    const deletions: Record<string, (f: Waiting) => Promise<StoredEvent>> = {
      'task.deleted': async (f) => {
        await api('DELETE', `/tasks/${f.task.number}`);
        return eventOf('task.deleted', f.task.id);
      },
      'comment.deleted': async (f) => {
        const { entityId } = await changes.comment!(f);
        await api('DELETE', `/comments/${entityId}`);
        return eventOf('comment.deleted', entityId);
      },
      'attachment.deleted': async (f) => {
        const { entityId } = await changes.attachment!(f);
        await api('DELETE', `/attachments/${entityId}`);
        return eventOf('attachment.deleted', entityId);
      },
    };

    test.each(Object.keys(deletions))(
      '%s says only that it is gone, to a bot on the board',
      async (type) => {
        const f = await waitingFixture();
        const event = await deletions[type]!(f);
        await enqueue(event);
        const { sent } = await attempt();
        expect(sent).toEqual([
          {
            eventId: event.id,
            type,
            occurredAt: event.occurredAt.toISOString(),
            companyId: event.companyId,
            entityType: event.entityType,
            entityId: event.entityId,
            actor: { kind: event.actorType, id: event.actorId },
            entity: null,
            deleted: true,
          },
        ]);
      },
    );

    test.each(Object.keys(deletions))(
      '%s is not sent once the bot left the board',
      async (type) => {
        const f = await waitingFixture();
        await enqueue(await deletions[type]!(f));
        await leaveBoard(f);
        expect(await attempt()).toEqual(NOT_SENT);
      },
    );
  });

  test('a time entry is never delivered, even to a webhook whose row asks for it', async () => {
    const f = await waitingFixture();
    const logged = await t.db.select().from(events).where(eq(events.type, 'time_entry.added'));
    expect(logged).toHaveLength(1);
    // The API refuses this type; the row is written here as a mistake or an old version could.
    await t.db
      .update(webhooks)
      .set({ eventTypes: ['time_entry.added'] })
      .where(eq(webhooks.id, f.hook.id));

    await enqueue(logged[0] as StoredEvent);

    expect(await t.db.select().from(webhookDeliveries)).toEqual([]);
  });
});
