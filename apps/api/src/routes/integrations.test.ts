// Integration accounts use the normal API visibility, never a browser password or write access.
import { events, permissionProfiles, userApiCredentials, users, webhooks } from '@rr/db';
import { eq, sql } from 'drizzle-orm';
import { hashPassword } from '../auth/passwords.js';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let admin: TestUser;
let cookie: string;
beforeEach(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
  cookie = await loginAs(t.app, admin);
});
afterEach(async () => t.close());

async function request(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
  auth: Record<string, string> = { cookie },
) {
  return t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: auth,
    ...(payload ? { payload } : {}),
  });
}
type Bot = {
  id: string;
  username: string;
  name: string;
  profileId: string;
  credentials: { appKey: string; userToken: string };
};
async function newBot(extra = {}): Promise<Bot> {
  const result = await request('POST', '/integrations/bots', {
    name: 'Leitor de tarefas',
    ...extra,
  });
  expect(result.statusCode).toBe(201);
  return result.json();
}
function credentials(bot: Bot) {
  return { 'app-key': bot.credentials.appKey, 'user-token': bot.credentials.userToken };
}

test('only a profile with integration permissions can manage bots', async () => {
  for (const role of ['manager', 'member', 'guest'] as const) {
    const person = await createTestUser(t.db, admin, { role });
    const denied = await request(
      'POST',
      '/integrations/bots',
      { name: 'Not allowed' },
      { cookie: await loginAs(t.app, person) },
    );
    expect(denied.statusCode).toBe(403);
  }
  await newBot();
});

test('bots get an encrypted profile pair and Somente leitura by default; lists never reveal credentials', async () => {
  const bot = await newBot();
  const [stored] = await t.db
    .select()
    .from(userApiCredentials)
    .where(eq(userApiCredentials.userId, bot.id));
  expect(stored!.userTokenEncrypted.startsWith('v2.')).toBe(true);
  expect(stored!.userTokenEncrypted.includes(bot.credentials.userToken)).toBe(false);
  const [user] = await t.db.select().from(users).where(eq(users.id, bot.id));
  expect(user!.passwordHash).toBeNull();
  const list = await request('GET', '/integrations/bots');
  expect(list.statusCode).toBe(200);
  expect(list.json().items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: bot.id, profileName: 'Somente leitura' }),
    ]),
  );
  expect(list.body.includes(bot.credentials.userToken)).toBe(false);
  const history = await t.db.select().from(events);
  expect(JSON.stringify(history).includes(bot.credentials.userToken)).toBe(false);
});

test('the bot reads only its board tasks through the existing API and cannot write even with an administrator profile', async () => {
  const [owner] = await t.db
    .select({ profileId: users.profileId })
    .from(users)
    .where(eq(users.id, admin.id));
  const elevated = await newBot({ profileId: owner!.profileId });
  const projectId = await createTestProject(t.db, admin);
  const write = await request(
    'POST',
    '/tasks',
    { title: 'Blocked', projectId },
    credentials(elevated),
  );
  expect(write.statusCode).toBe(403);
  const bot = await newBot();
  const own = (
    await request('POST', '/boards', { name: 'Bot-visible board', memberIds: [bot.id] })
  ).json();
  const hidden = (await request('POST', '/boards', { name: 'Hidden board' })).json();
  const task = (
    await request('POST', '/tasks', {
      title: 'Visible integration task',
      boardId: own.id,
      projectId,
    })
  ).json();
  const secret = (
    await request('POST', '/tasks', {
      title: 'Hidden integration task',
      boardId: hidden.id,
      projectId,
    })
  ).json();
  expect(
    (await request('GET', `/tasks/${task.number}`, undefined, credentials(bot))).statusCode,
  ).toBe(200);
  expect(
    (await request('GET', `/tasks/${secret.number}`, undefined, credentials(bot))).statusCode,
  ).toBe(404);
  const people = (await request('GET', '/users?limit=100')).json();
  expect(people.items.some((person: { id: string }) => person.id === bot.id)).toBe(false);
});

test('a removed bot loses API access immediately and cannot authenticate with a password', async () => {
  const bot = await newBot();
  expect((await request('DELETE', `/integrations/bots/${bot.id}`)).statusCode).toBe(204);
  expect((await request('GET', '/boards', undefined, credentials(bot))).statusCode).toBe(401);
  const login = await t.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: bot.username, password: 'synthetic-bot-password' },
  });
  expect(login.statusCode).toBe(401);
});

test('webhook secrets are returned once, encrypted at rest and omitted from the list', async () => {
  const bot = await newBot();
  const result = await request('POST', '/integrations/webhooks', {
    name: 'Task changes',
    url: 'https://example.com/hooks',
    botUserId: bot.id,
    eventTypes: ['task.created', 'task.updated'],
  });
  expect(result.statusCode).toBe(201);
  const hook = result.json();
  expect(typeof hook.signingSecret).toBe('string');
  expect(hook.signingSecret.length).toBeGreaterThanOrEqual(32);
  const [stored] = await t.db.select().from(webhooks).where(eq(webhooks.id, hook.id));
  expect(stored!.signingSecretEncrypted.startsWith('v2.')).toBe(true);
  expect(stored!.signingSecretEncrypted.includes(hook.signingSecret)).toBe(false);
  const list = await request('GET', '/integrations/webhooks');
  expect(list.statusCode).toBe(200);
  expect(list.body.includes(hook.signingSecret)).toBe(false);
  expect(
    (
      await request('POST', '/integrations/webhooks', {
        name: 'Insecure',
        url: 'http://example.com/hooks',
        botUserId: bot.id,
        eventTypes: ['task.created'],
      })
    ).statusCode,
  ).toBe(400);
});

test('administrator bots do not count as a remaining human administrator', async () => {
  const [owner] = await t.db
    .select({ profileId: users.profileId })
    .from(users)
    .where(eq(users.id, admin.id));
  await newBot({ profileId: owner!.profileId });
  const [member] = await t.db
    .select({ id: permissionProfiles.id })
    .from(permissionProfiles)
    .where(eq(permissionProfiles.builtInRole, 'member'));
  const changed = await request('PATCH', `/users/${admin.id}`, { profileId: member!.id });
  expect(changed.statusCode).toBe(422);
  expect(changed.json().error.code).toBe('last_administrator');
});

test('webhook-only administrators may choose existing bots without managing credentials', async () => {
  const bot = await newBot();
  const profile = await request('POST', '/permission-profiles', {
    name: 'Webhook operator',
    grants: ['integrations.webhooks'],
  });
  expect(profile.statusCode).toBe(201);
  const person = await createTestUser(t.db, admin, { role: 'member' });
  expect(
    (await request('PATCH', `/users/${person.id}`, { profileId: profile.json().id })).statusCode,
  ).toBe(200);
  const auth = { cookie: await loginAs(t.app, person) };
  expect((await request('GET', '/integrations/bots', undefined, auth)).statusCode).toBe(200);
  expect((await request('POST', '/integrations/bots', { name: 'Denied' }, auth)).statusCode).toBe(
    403,
  );
  expect(
    (await request('DELETE', `/integrations/bots/${bot.id}`, undefined, auth)).statusCode,
  ).toBe(404);
  expect(
    (
      await request(
        'POST',
        '/integrations/webhooks',
        {
          name: 'Allowed',
          url: 'https://receiver.invalid/hook',
          botUserId: bot.id,
          eventTypes: ['task.created'],
        },
        auth,
      )
    ).statusCode,
  ).toBe(201);
});

test.each(['manager', 'member', 'guest'] as const)(
  '%s cannot read or change webhook settings',
  async (role) => {
    const bot = await newBot();
    const body = {
      name: 'Private hook',
      url: 'https://receiver.invalid/hook',
      botUserId: bot.id,
      eventTypes: ['task.created'],
    };
    const created = await request('POST', '/integrations/webhooks', body);
    const id = created.json().id;
    const person = await createTestUser(t.db, admin, { role });
    const auth = { cookie: await loginAs(t.app, person) };
    expect((await request('GET', '/integrations/webhooks', undefined, auth)).statusCode).toBe(404);
    expect(
      (await request('GET', `/integrations/webhooks/${id}/deliveries`, undefined, auth)).statusCode,
    ).toBe(404);
    expect((await request('POST', '/integrations/webhooks', body, auth)).statusCode).toBe(403);
    expect(
      (await request('PATCH', `/integrations/webhooks/${id}`, { isActive: false }, auth))
        .statusCode,
    ).toBe(404);
    expect(
      (await request('DELETE', `/integrations/webhooks/${id}`, undefined, auth)).statusCode,
    ).toBe(404);
    expect(
      (await request('POST', `/integrations/webhooks/${id}/deliveries/${id}/retry`, {}, auth))
        .statusCode,
    ).toBe(404);
  },
);

test('bots never appear among the people bound to a permission profile', async () => {
  const bot = await newBot();
  const profiles = await request('GET', '/permission-profiles');
  expect(
    profiles
      .json()
      .items.flatMap((profile: { people: { id: string }[] }) => profile.people)
      .some((person: { id: string }) => person.id === bot.id),
  ).toBe(false);
});

test('readable bot and webhook reports exclude credentials and do not invent work hours for bots', async () => {
  const bot = await newBot();
  const hook = (
    await request('POST', '/integrations/webhooks', {
      name: 'Readable hook',
      url: 'https://receiver.invalid/hook?private=not-for-reports',
      botUserId: bot.id,
      eventTypes: ['task.created'],
    })
  ).json();
  const { rows: people } = await t.db.execute(
    sql`SELECT is_bot FROM report_people WHERE user_id=${bot.id}`,
  );
  expect(people).toEqual([expect.objectContaining({ is_bot: 'Sim' })]);
  const { rows: hours } = await t.db.execute(
    sql`SELECT * FROM report_weekly_work_hours WHERE user_id=${bot.id}`,
  );
  expect(hours).toEqual([]);
  const { rows: hooks } = await t.db.execute(
    sql`SELECT * FROM report_webhooks WHERE webhook_id=${hook.id}`,
  );
  expect(hooks).toEqual([
    expect.objectContaining({ webhook: 'Readable hook', bot: 'Leitor de tarefas' }),
  ]);
  expect(JSON.stringify(hooks)).not.toContain('not-for-reports');
  expect(JSON.stringify(hooks)).not.toContain(hook.signingSecret);
  const { rows: deliveries } = await t.db.execute(sql`SELECT * FROM report_webhook_deliveries`);
  expect(deliveries).toEqual([]);
});

test('bots are absent from assignment, follower and capacity choices and cannot join people teams', async () => {
  const bot = await newBot();
  const created = await request('POST', '/boards', { name: 'Bot capacity', memberIds: [bot.id] });
  expect(created.statusCode).toBe(201);
  const board = created.json();
  expect(
    (
      await request('PATCH', `/boards/${board.id}`, {
        isSprint: true,
        sprintStartsOn: '2026-12-01',
        sprintEndsOn: '2026-12-11',
      })
    ).statusCode,
  ).toBe(200);
  expect((await request('GET', `/boards/${board.id}/people`)).json().userIds).not.toContain(bot.id);
  const capacity = await request('GET', `/boards/${board.id}/capacity`);
  expect(capacity.statusCode).toBe(200);
  expect(
    capacity.json().participants.some((person: { userId: string }) => person.userId === bot.id),
  ).toBe(false);
  const followable = await request('GET', '/people/followable');
  expect(followable.json().items.some((person: { id: string }) => person.id === bot.id)).toBe(
    false,
  );
  const team = (await request('POST', '/teams', { name: 'People only' })).json();
  expect((await request('POST', `/teams/${team.id}/members`, { userId: bot.id })).statusCode).toBe(
    404,
  );
});

test('a bot cannot log in even if a legacy password hash is present', async () => {
  const bot = await newBot();
  await t.db
    .update(users)
    .set({ passwordHash: await hashPassword('test-only-long-password') })
    .where(eq(users.id, bot.id));
  const response = await request(
    'POST',
    '/auth/login',
    { username: bot.username, password: 'test-only-long-password' },
    {},
  );
  expect(response.statusCode).toBe(401);
});

test('a hook belonging to another company is hidden from an administrator too', async () => {
  const bot = await newBot();
  const hook = (
    await request('POST', '/integrations/webhooks', {
      name: 'Company A',
      url: 'https://receiver.invalid/hook',
      botUserId: bot.id,
      eventTypes: ['task.created'],
    })
  ).json();
  const { admin: other } = await seedCompany(t.db);
  const auth = { cookie: await loginAs(t.app, other) };
  expect((await request('GET', '/integrations/webhooks', undefined, auth)).json().items).toEqual(
    [],
  );
  expect(
    (await request('GET', `/integrations/webhooks/${hook.id}/deliveries`, undefined, auth))
      .statusCode,
  ).toBe(404);
  expect(
    (await request('PATCH', `/integrations/webhooks/${hook.id}`, { isActive: false }, auth))
      .statusCode,
  ).toBe(404);
  expect((await request('GET', `/integrations/bots/${bot.id}`, undefined, auth)).statusCode).toBe(
    404,
  );
});

test('existing user-defined read-only names do not prevent bot creation', async () => {
  for (const name of ['Somente leitura', 'Somente leitura (integrações)']) {
    expect((await request('POST', '/permission-profiles', { name, grants: [] })).statusCode).toBe(
      201,
    );
  }
  await newBot();
});

// Main's explicit sprint participant list landed after the bot rules; bots must stay out of it.
test('a bot cannot be chosen as a sprint participant and never counts in the capacity report', async () => {
  const bot = await newBot();
  const board = (
    await request('POST', '/boards', { name: 'Bot staffing', memberIds: [bot.id] })
  ).json();
  await request('PATCH', `/boards/${board.id}`, {
    isSprint: true,
    sprintStartsOn: '2026-12-01',
    sprintEndsOn: '2026-12-11',
  });
  const chosen = await request('PUT', `/boards/${board.id}/sprint-participants`, {
    userIds: [admin.id, bot.id],
  });
  expect(chosen.statusCode).toBe(404);
  // Even a row written around the command keeps the bot out of the readable capacity report.
  await t.db.execute(
    sql`INSERT INTO sprint_participants (board_id,user_id,company_id,created_at) VALUES (${board.id},${bot.id},${admin.companyId},now())`,
  );
  const { rows } = await t.db.execute(
    sql`SELECT user_id FROM report_sprint_capacity WHERE board_id=${board.id}`,
  );
  expect(rows).toEqual([]);
});

// Personal automations run as the acting person; a bot can neither own nor trigger one.
test('a bot cannot create personal automations, so none ever run for it', async () => {
  const bot = await newBot();
  const tag = (await request('POST', '/tags', { name: 'Bot tag' })).json();
  const created = await request(
    'POST',
    '/me/automations',
    {
      name: 'Bot rule',
      description: '',
      isEnabled: true,
      trigger: 'timer_started',
      conditions: { boardId: null, projectId: null, taskTypeId: null },
      actions: [{ kind: 'add_tags', tagIds: [tag.id] }],
    },
    credentials(bot),
  );
  expect(created.statusCode).toBe(403);
  const listed = await request('GET', '/me/automations', undefined, credentials(bot));
  expect(listed.json().items).toEqual([]);
});
