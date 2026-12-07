// Regression: a webhook's signing secret belongs to the receiver it was given to. Moving the
// webhook to another URL makes a new secret, shown once in that answer; the old receiver's secret
// no longer signs anything. A rename or a pause keeps the secret.
import { events, webhooks } from '@rr/db';
import { decryptSecret, secretContext } from '../secrets.js';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

let t: TestApp;
let cookie: string;
beforeEach(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
});
afterEach(async () => t.close());

async function request(method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object) {
  return t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
}

async function storedSecret(id: string): Promise<string> {
  const [row] = await t.db.select().from(webhooks).where(eq(webhooks.id, id));
  return decryptSecret(
    row!.signingSecretEncrypted,
    t.config.secretsKey!,
    secretContext.webhookSigningSecret(id),
  );
}

async function newWebhook() {
  const bot = (await request('POST', '/integrations/bots', { name: 'Leitor' })).json();
  const created = await request('POST', '/integrations/webhooks', {
    name: 'Task changes',
    url: 'https://first.example/hooks',
    botUserId: bot.id,
    eventTypes: ['task.created'],
  });
  expect(created.statusCode).toBe(201);
  return created.json() as { id: string; signingSecret: string };
}

test('moving a webhook to another URL gives it a new signing secret, shown once', async () => {
  const hook = await newWebhook();

  const moved = await request('PATCH', `/integrations/webhooks/${hook.id}`, {
    url: 'https://second.example/hooks',
  });

  expect(moved.statusCode).toBe(200);
  const { signingSecret } = moved.json();
  expect(typeof signingSecret).toBe('string');
  expect(signingSecret).not.toBe(hook.signingSecret);
  expect(await storedSecret(hook.id)).toBe(signingSecret);
  const list = await request('GET', '/integrations/webhooks');
  expect(list.body).not.toContain(signingSecret);
  const [updated] = await t.db
    .select()
    .from(events)
    .where(and(eq(events.entityId, hook.id), eq(events.type, 'webhook.updated')));
  expect(updated!.payload).toMatchObject({ signingSecretRotated: true });
  expect(JSON.stringify(updated!.payload)).not.toContain(signingSecret);
});

test('renaming or pausing a webhook keeps its signing secret and shows none', async () => {
  const hook = await newWebhook();

  const renamed = await request('PATCH', `/integrations/webhooks/${hook.id}`, { name: 'Outro' });
  const paused = await request('PATCH', `/integrations/webhooks/${hook.id}`, { isActive: false });

  expect(renamed.json()).not.toHaveProperty('signingSecret');
  expect(paused.json()).not.toHaveProperty('signingSecret');
  expect(await storedSecret(hook.id)).toBe(hook.signingSecret);
});
