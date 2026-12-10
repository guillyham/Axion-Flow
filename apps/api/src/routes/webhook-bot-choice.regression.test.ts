// A webhook delivers what its bot sees. Whoever sets one up without being an administrator may
// only pick a bot that sees no more than they do, and changing where an existing webhook
// delivers, or as whom, asks the same of the person making the change.
import { users } from '@rr/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let admin: TestUser;
let adminCookie: string;
beforeEach(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
  adminCookie = await loginAs(t.app, admin);
});
afterEach(async () => t.close());

async function request(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  cookie: string,
  payload?: object,
) {
  return t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
}

async function newBot(name: string, extra: object = {}): Promise<{ id: string }> {
  const bot = await request('POST', '/integrations/bots', adminCookie, { name, ...extra });
  expect(bot.statusCode, bot.body).toBe(201);
  return bot.json();
}

async function administratorBot() {
  const [owner] = await t.db
    .select({ profileId: users.profileId })
    .from(users)
    .where(eq(users.id, admin.id));
  return newBot('Robô administrador', { profileId: owner!.profileId });
}

/** A person whose profile grants managing webhooks and nothing else. */
async function webhookManager() {
  const profile = await request('POST', '/permission-profiles', adminCookie, {
    name: `Webhooks ${Math.random()}`,
    grants: ['integrations.webhooks'],
  });
  expect(profile.statusCode, profile.body).toBe(201);
  const person = await createTestUser(t.db, admin, { role: 'member' });
  const bound = await request('PATCH', `/users/${person.id}`, adminCookie, {
    profileId: profile.json().id,
  });
  expect(bound.statusCode, bound.body).toBe(200);
  return { person, cookie: await loginAs(t.app, person) };
}

const hookBody = (botUserId: string) => ({
  name: 'Integração',
  url: 'https://receiver.invalid/hook',
  botUserId,
  eventTypes: ['task.created', 'task.updated'],
});

test('a webhook manager who is not an administrator cannot pick a bot with an administrator profile', async () => {
  const bot = await administratorBot();
  const { cookie } = await webhookManager();

  const hook = await request('POST', '/integrations/webhooks', cookie, hookBody(bot.id));
  expect(hook.statusCode).toBe(403);
  expect(hook.json().error.details).toEqual({ reason: 'webhook_bot_sees_more' });
});

test('a webhook manager cannot pick a bot that is on a board they cannot open', async () => {
  const bot = await newBot('Leitor da diretoria');
  const board = await request('POST', '/boards', adminCookie, {
    name: 'Quadro da diretoria',
    memberIds: [bot.id],
  });
  expect(board.statusCode, board.body).toBe(201);
  const { cookie } = await webhookManager();

  const hook = await request('POST', '/integrations/webhooks', cookie, hookBody(bot.id));
  expect(hook.statusCode).toBe(403);
});

test('a webhook manager may pick a bot that sees only what they see', async () => {
  const { person, cookie } = await webhookManager();
  const bot = await newBot('Leitor do time');
  const board = await request('POST', '/boards', adminCookie, {
    name: 'Quadro do time',
    memberIds: [bot.id, person.id],
  });
  expect(board.statusCode, board.body).toBe(201);

  const hook = await request('POST', '/integrations/webhooks', cookie, hookBody(bot.id));
  expect(hook.statusCode, hook.body).toBe(201);
});

test('an administrator may pick any bot', async () => {
  const bot = await administratorBot();
  const hook = await request('POST', '/integrations/webhooks', adminCookie, hookBody(bot.id));
  expect(hook.statusCode, hook.body).toBe(201);
});

test('changing where a webhook delivers, or its bot, checks the bot against the person changing it', async () => {
  const broad = await administratorBot();
  const narrow = await newBot('Leitor restrito');
  const created = await request('POST', '/integrations/webhooks', adminCookie, hookBody(broad.id));
  expect(created.statusCode, created.body).toBe(201);
  const id = created.json().id;
  const { cookie } = await webhookManager();

  const moved = await request('PATCH', `/integrations/webhooks/${id}`, cookie, {
    url: 'https://other-receiver.invalid/hook',
  });
  expect(moved.statusCode).toBe(403);

  const renamed = await request('PATCH', `/integrations/webhooks/${id}`, cookie, {
    name: 'Integração renomeada',
    url: 'https://receiver.invalid/hook',
    botUserId: broad.id,
  });
  expect(renamed.statusCode, renamed.body).toBe(200);

  const narrowed = await request('PATCH', `/integrations/webhooks/${id}`, cookie, {
    botUserId: narrow.id,
  });
  expect(narrowed.statusCode, narrowed.body).toBe(200);

  const widened = await request('PATCH', `/integrations/webhooks/${id}`, cookie, {
    botUserId: broad.id,
  });
  expect(widened.statusCode).toBe(403);
});

test('the webhook bot picker lists only the bots the person may pick', async () => {
  const broad = await administratorBot();
  const narrow = await newBot('Leitor restrito');
  const { cookie } = await webhookManager();

  const choices = await request('GET', '/integrations/webhooks/bots', cookie);
  expect(choices.statusCode, choices.body).toBe(200);
  const ids = choices.json().items.map((bot: { id: string }) => bot.id);
  expect(ids).toContain(narrow.id);
  expect(ids).not.toContain(broad.id);

  const all = await request('GET', '/integrations/webhooks/bots', adminCookie);
  expect(all.json().items.map((bot: { id: string }) => bot.id)).toEqual(
    expect.arrayContaining([broad.id, narrow.id]),
  );
});

/** A person and a bot, each on a profile of its own: webhooks plus the board line at `reach`. */
async function onProfileWith(
  who: 'person' | 'bot',
  reach: 'administered' | 'all' | null,
  name: string,
) {
  const profile = await request('POST', '/permission-profiles', adminCookie, {
    name: `${name} ${Math.random()}`,
    grants:
      reach === null ? ['integrations.webhooks'] : ['integrations.webhooks', 'boards.edit_stages'],
    ...(reach === null ? {} : { reaches: { 'boards.edit_stages': reach } }),
  });
  expect(profile.statusCode, profile.body).toBe(201);
  if (who === 'bot') return newBot(name, { profileId: profile.json().id });
  const person = await createTestUser(t.db, admin, { role: 'member' });
  const bound = await request('PATCH', `/users/${person.id}`, adminCookie, {
    profileId: profile.json().id,
  });
  expect(bound.statusCode, bound.body).toBe(200);
  return { cookie: await loginAs(t.app, person) };
}

test('a bot whose profile has a board line at os que administra is pickable by someone with at least that reach', async () => {
  const bot = (await onProfileWith('bot', 'administered', 'Robô de quadros')) as { id: string };
  const sameReach = (await onProfileWith('person', 'administered', 'Mesmo alcance')) as {
    cookie: string;
  };
  const wider = (await onProfileWith('person', 'all', 'Alcance maior')) as { cookie: string };

  for (const { cookie } of [sameReach, wider]) {
    const hook = await request('POST', '/integrations/webhooks', cookie, hookBody(bot.id));
    expect(hook.statusCode, hook.body).toBe(201);
  }
});

test('a bot with a board line the person lacks, or has at a narrower reach, is not pickable', async () => {
  const administeredBot = (await onProfileWith('bot', 'administered', 'Robô estreito')) as {
    id: string;
  };
  const allBot = (await onProfileWith('bot', 'all', 'Robô largo')) as { id: string };
  const without = (await onProfileWith('person', null, 'Sem a linha')) as { cookie: string };
  const narrower = (await onProfileWith('person', 'administered', 'Alcance menor')) as {
    cookie: string;
  };

  const lacking = await request(
    'POST',
    '/integrations/webhooks',
    without.cookie,
    hookBody(administeredBot.id),
  );
  expect(lacking.statusCode).toBe(403);
  expect(lacking.json().error.details).toEqual({ reason: 'webhook_bot_sees_more' });
  const tooNarrow = await request(
    'POST',
    '/integrations/webhooks',
    narrower.cookie,
    hookBody(allBot.id),
  );
  expect(tooNarrow.statusCode).toBe(403);
  expect(tooNarrow.json().error.details).toEqual({ reason: 'webhook_bot_sees_more' });
});
