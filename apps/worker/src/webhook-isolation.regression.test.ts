// Regression: webhook deliveries run in several lanes, at most one attempt per webhook at a time,
// so a receiver that never answers holds one lane and its own queue, never every other webhook.
// A fake transport only: no request leaves the test.
import { events, webhookDeliveries, webhooks } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '@rr/api/src/test/helpers.js';
import { createWebhookProjector } from '@rr/api/src/webhooks/project-entity.js';
import type { DispatcherLogger } from './outbox.js';
import { createWebhookHandler, runWebhookDeliveries } from './webhooks.js';

const quietLogger: DispatcherLogger = { info() {}, warn() {}, error() {} };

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

async function api(path: string, payload: object) {
  const response = await t.app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie },
    payload,
  });
  expect(response.statusCode).toBeLessThan(300);
  return response.json();
}

/** Two webhooks on task.created, a slow one made first, and two tasks: two deliveries each. */
async function twoWebhooksWithTwoEventsEach() {
  const bot = await api('/integrations/bots', { name: 'Webhook reader' });
  const board = await api('/boards', { name: 'Webhook board', memberIds: [bot.id] });
  for (const name of ['slow', 'fast']) {
    await api('/integrations/webhooks', {
      name,
      url: `https://${name}.receiver.example/hook`,
      botUserId: bot.id,
      eventTypes: ['task.created'],
    });
  }
  const customer = await api('/clients', { name: 'Webhook client' });
  const taskProject = await api('/projects', { clientId: customer.id, name: 'Webhook project' });
  t.clock.advance(1);
  const handler = createWebhookHandler({ db: t.db, now: t.clock.now });
  for (const title of ['First task', 'Second task']) {
    const task = await api('/tasks', { boardId: board.id, projectId: taskProject.id, title });
    const [event] = await t.db
      .select()
      .from(events)
      .where(and(eq(events.entityId, task.id), eq(events.type, 'task.created')));
    await handler.handle(event as StoredEvent);
  }
}

async function deliveredTo(host: string): Promise<number> {
  const rows = await t.db
    .select({ status: webhookDeliveries.status, webhookId: webhookDeliveries.webhookId })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.status, 'succeeded'));
  const hooks = await t.db.select().from(webhooks);
  const ids = new Set(hooks.filter((hook) => hook.url.includes(host)).map((hook) => hook.id));
  return rows.filter((row) => ids.has(row.webhookId)).length;
}

test('a receiver that never answers holds only its own deliveries, one at a time', async () => {
  await twoWebhooksWithTwoEventsEach();
  const slowAttempts: string[] = [];
  const stop = new AbortController();
  const running = runWebhookDeliveries({
    db: t.db,
    config: t.config,
    project: project.read,
    now: t.clock.now,
    logger: quietLogger,
    signal: stop.signal,
    concurrency: 2,
    send: async (input) => {
      if (input.url.includes('slow')) {
        slowAttempts.push(input.url);
        await new Promise((_resolve, reject) =>
          input.signal?.addEventListener('abort', () => reject(new Error('stopped'))),
        );
      }
      return { statusCode: 204 };
    },
  });
  try {
    await vi.waitFor(
      async () => {
        expect(await deliveredTo('fast')).toBe(2);
        expect(slowAttempts).toHaveLength(1);
      },
      { timeout: 8000 },
    );
    // A free lane does not start the silent receiver's second delivery while its first is out.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(slowAttempts).toHaveLength(1);
  } finally {
    stop.abort();
    await running;
  }
});
