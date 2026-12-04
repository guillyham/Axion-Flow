// Durable retries use an injected clock and fake transport; visibility uses the real API projection.
import { events, users, webhookDeliveries } from '@rr/db';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '@rr/api/src/test/helpers.js';
import { createWebhookProjector } from '@rr/api/src/webhooks/project-entity.js';
import { createWebhookHandler, deliverNextWebhook } from './webhooks.js';
import type { StoredEvent } from '@rr/shared';
import { systemActor } from '@rr/api/src/commands/companies.js';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import {
  claimWebhookDelivery,
  finishWebhookAttempt,
} from '@rr/api/src/commands/webhook-deliveries.js';

let t: TestApp;
let cookie: string;
let project: ReturnType<typeof createWebhookProjector>;
beforeEach(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
  project = createWebhookProjector({ db: t.db, config: t.config, now: t.clock.now });
});
afterEach(async () => {
  await project.close();
  await t.close();
});

async function api(method: 'POST' | 'DELETE', path: string, payload?: object) {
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
  return { bot, board, hook, task, event: event as StoredEvent };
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
