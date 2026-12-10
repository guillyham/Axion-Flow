import type { Db } from '@rr/db';
import { newId, type StoredEvent } from '@rr/shared';
import { userActor } from '../commands/users.js';
import { companyDelivery } from './company-topic.js';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { connect, listen, type Client } from './live-test-client.js';

const POLL_MS = 10;

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let base: string;

let admin: TestUser;
let manager: TestUser;
let member: TestUser;
/** In the company, on no board. */
let outsider: TestUser;
let otherAdmin: TestUser;
const cookies = {} as Record<'admin' | 'manager' | 'member' | 'outsider' | 'otherAdmin', string>;
type Who = keyof typeof cookies;

/** Created by the manager, with the member on it. */
let board: any;
let projectId: string;
let doing: any;

const clients: Client[] = [];

async function call(
  who: Who,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  payload?: object,
) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, `${method} ${path}: ${res.body}`).toBeLessThan(300);
  return res.body === '' ? null : res.json();
}

/** A socket of `who` subscribed to the `company` topic. */
async function onCompanyTopic(who: Who): Promise<Client> {
  const client = await connect(base, { cookie: cookies[who] });
  clients.push(client);
  expect(await client.subscribe('company')).toEqual({ op: 'subscribed', topic: 'company' });
  return client;
}

/**
 * Resolves once every event written before the call has reached `subjects`: the relay sends events
 * in feed order, so once the admin hears a marker written now (a new team, which goes to everyone
 * in the company), each subject's round trip proves the earlier sends have arrived.
 */
async function flush(...subjects: Client[]): Promise<void> {
  const watcher = await onCompanyTopic('admin');
  const team = await call('admin', 'POST', '/teams', { name: `Marcador ${newId()}` });
  await watcher.waitFor((m) => m.op === 'event' && m.event.entityId === team.id, 'the marker');
  for (const subject of subjects) await subject.roundTrip();
}

function eventTypesOf(client: Client, entityId: string): string[] {
  return client
    .events()
    .filter((m) => m.event.entityId === entityId)
    .map((m) => m.event.type);
}

beforeAll(async () => {
  t = await buildTestApp({ live: { pollMs: POLL_MS } });
  ({ app, db } = t);
  base = await listen(app);

  ({ admin, member } = await seedCompany(db));
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  ({ admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' }));
  for (const [who, user] of Object.entries({ admin, manager, member, outsider, otherAdmin })) {
    cookies[who as Who] = await loginAs(app, user);
  }

  board = await call('manager', 'POST', '/boards', { name: 'Produção' });
  doing = await call('manager', 'POST', `/boards/${board.id}/stages`, { name: 'Fazendo' });
  await call('manager', 'POST', `/boards/${board.id}/members`, { userId: member.id });
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  for (const client of clients) client.ws.terminate();
  await t?.close();
});

describe('the company topic', () => {
  it('tells who sees a task that it moved, with its number and board and no payload', async () => {
    const byMember = await onCompanyTopic('member');
    const byOutsider = await onCompanyTopic('outsider');
    const byOtherCompany = await onCompanyTopic('otherAdmin');

    const task = await call('manager', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Mover',
    });
    await call('manager', 'POST', `/tasks/${task.number}/move`, { stageId: doing.id });
    await flush(byMember, byOutsider, byOtherCompany);

    const moved = byMember.events().find((m) => m.event.type === 'task.moved');
    expect(moved).toMatchObject({
      op: 'event',
      topic: 'company',
      event: {
        type: 'task.moved',
        entityType: 'task',
        entityId: task.id,
        payload: {},
        subject: { taskNumber: task.number, boardIds: [board.id] },
        actor: { kind: 'user', id: manager.id },
      },
    });
    expect(eventTypesOf(byOutsider, task.id)).toEqual([]);
    expect(eventTypesOf(byOtherCompany, task.id)).toEqual([]);
  });

  it('tells who sees the task that started a board rule that the rule ran, with that task', async () => {
    const task = await call('manager', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Regra',
    });
    const event = {
      id: newId(),
      companyId: admin.companyId,
      type: 'board_automation.ran',
      entityType: 'board_automation',
      entityId: newId(),
      payload: { taskId: task.id },
    } as unknown as StoredEvent;

    const delivery = await companyDelivery(db, event);

    expect(delivery?.subject).toEqual({ taskNumber: task.number, boardIds: [board.id] });
    const memberActor = userActor(member);
    const outsiderActor = userActor(outsider);
    const hearing = await delivery?.whoMayHear([memberActor, outsiderActor]);
    expect(hearing?.has(memberActor)).toBe(true);
    expect(hearing?.has(outsiderActor)).toBe(false);
  });

  it('says a comment changed on its task, and never sends its text', async () => {
    const byMember = await onCompanyTopic('member');
    const task = await call('manager', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Comentar',
    });
    const comment = await call('manager', 'POST', `/tasks/${task.number}/comments`, {
      body: 'Texto que não viaja',
    });
    await flush(byMember);

    const created = byMember.events().find((m) => m.event.entityId === comment.id);
    expect(created.event).toMatchObject({
      type: 'comment.created',
      payload: {},
      subject: { taskNumber: task.number, boardIds: [board.id] },
    });
    expect(JSON.stringify(byMember.messages)).not.toContain('Texto que não viaja');
  });

  it('tells who saw a deleted task’s board that it is gone', async () => {
    const byMember = await onCompanyTopic('member');
    const byOutsider = await onCompanyTopic('outsider');
    const task = await call('manager', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Apagar',
    });
    await call('manager', 'DELETE', `/tasks/${task.number}`);
    await flush(byMember, byOutsider);

    const deleted = byMember.events().find((m) => m.event.type === 'task.deleted');
    expect(deleted.event).toMatchObject({
      entityId: task.id,
      subject: { taskNumber: task.number, boardIds: [board.id] },
    });
    expect(eventTypesOf(byOutsider, task.id)).toEqual([]);
  });

  it('tells everyone in the company, and no one outside it, that a team changed', async () => {
    const byOutsider = await onCompanyTopic('outsider');
    const byOtherCompany = await onCompanyTopic('otherAdmin');
    const team = await call('admin', 'POST', '/teams', { name: 'Suporte' });
    await call('admin', 'PATCH', `/teams/${team.id}`, { name: 'Suporte N1' });
    await flush(byOutsider, byOtherCompany);

    expect(eventTypesOf(byOutsider, team.id)).toEqual(['team.created', 'team.updated']);
    expect(byOutsider.events().find((m) => m.event.entityId === team.id).event.payload).toEqual({});
    expect(eventTypesOf(byOtherCompany, team.id)).toEqual([]);
  });

  it('tells everyone in the company that a justification reason was added or moved', async () => {
    const byOutsider = await onCompanyTopic('outsider');
    const byOtherCompany = await onCompanyTopic('otherAdmin');
    const first = await call('admin', 'POST', '/justification-reasons', { name: 'Consulta' });
    const second = await call('admin', 'POST', '/justification-reasons', { name: 'Greve' });
    await call('admin', 'PUT', '/justification-reasons/order', {
      reasonIds: [second.id, first.id],
    });
    await flush(byOutsider, byOtherCompany);

    expect(eventTypesOf(byOutsider, first.id)).toEqual([
      'justification_reason.created',
      'justification_reason.updated',
    ]);
    expect(eventTypesOf(byOtherCompany, first.id)).toEqual([]);
  });

  it('tells only the person who starred a board', async () => {
    const byMember = await onCompanyTopic('member');
    const byManager = await onCompanyTopic('manager');
    await call('member', 'PUT', `/me/board-favourites/${board.id}`);
    await flush(byMember, byManager);

    expect(eventTypesOf(byMember, member.id)).toContain('user.board_favourited');
    expect(eventTypesOf(byManager, member.id)).toEqual([]);
  });

  it('tells only the person whose task order changed', async () => {
    const byMember = await onCompanyTopic('member');
    const byManager = await onCompanyTopic('manager');
    const task = await call('member', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Minha vez',
    });
    await call('member', 'PUT', '/me/task-priorities', { taskNumbers: [task.number] });
    await flush(byMember, byManager);

    expect(eventTypesOf(byMember, member.id)).toContain('user.task_priorities_set');
    expect(eventTypesOf(byManager, member.id)).toEqual([]);
  });

  it('keeps personal automation changes private to their owner', async () => {
    const byMember = await onCompanyTopic('member');
    const byManager = await onCompanyTopic('manager');
    const byOtherCompany = await onCompanyTopic('otherAdmin');
    const tag = await call('admin', 'POST', '/tags', { name: 'Private automation tag' });
    const rule = await call('member', 'POST', '/me/automations', {
      name: 'My private rule',
      description: '',
      isEnabled: true,
      trigger: 'timer_started',
      conditions: { boardId: null, projectId: null, taskTypeId: null },
      actions: [{ kind: 'add_tags', tagIds: [tag.id] }],
    });
    await flush(byMember, byManager, byOtherCompany);
    expect(eventTypesOf(byMember, member.id)).toContain('user.automation_set');
    expect(eventTypesOf(byManager, member.id)).not.toContain('user.automation_set');
    expect(eventTypesOf(byOtherCompany, member.id)).not.toContain('user.automation_set');
    expect(
      byMember.events().find((message) => message.event.type === 'user.automation_set')!.event
        .payload,
    ).toEqual({});
    await call('member', 'DELETE', `/me/automations/${rule.id}`);
  });

  it('tells only who may open custom reports that one was saved, renamed or deleted', async () => {
    const byAdmin = await onCompanyTopic('admin');
    const byMember = await onCompanyTopic('member');
    const byOtherCompany = await onCompanyTopic('otherAdmin');
    const sql = 'SELECT name AS segredo_do_relatorio FROM report_people';
    const report = await call('admin', 'POST', '/reports/custom', { name: 'Pessoas', sql });
    await call('admin', 'PATCH', `/reports/custom/${report.id}`, { name: 'Pessoas do time' });
    await call('admin', 'DELETE', `/reports/custom/${report.id}`);
    await flush(byAdmin, byMember, byOtherCompany);

    expect(eventTypesOf(byAdmin, report.id)).toEqual([
      'custom_report.created',
      'custom_report.updated',
      'custom_report.deleted',
    ]);
    expect(eventTypesOf(byMember, report.id)).toEqual([]);
    expect(eventTypesOf(byOtherCompany, report.id)).toEqual([]);
    expect(JSON.stringify(byAdmin.messages)).not.toContain('segredo_do_relatorio');
  });

  it('never sends sessions, tokens or preferences', async () => {
    const byMember = await onCompanyTopic('member');
    await loginAs(app, member);
    await call('member', 'POST', '/api-tokens', { kind: 'personal', name: 'Script' });
    await flush(byMember);

    const types = byMember.events().map((m) => m.event.type as string);
    expect(types.filter((type) => /^(session|api_token)\.|preferences/.test(type))).toEqual([]);
  });
});

it('only webhook operators receive webhook invalidations and no secrets travel on the socket', async () => {
  const watcher = await onCompanyTopic('admin');
  const denied = await onCompanyTopic('manager');
  const bot = await call('admin', 'POST', '/integrations/bots', {
    name: 'Live integration reader',
  });
  const hook = await call('admin', 'POST', '/integrations/webhooks', {
    name: 'Live hook',
    url: 'https://receiver.invalid/hook',
    botUserId: bot.id,
    eventTypes: ['task.created'],
  });
  await flush(watcher, denied);
  expect(eventTypesOf(watcher, hook.id)).toContain('webhook.created');
  expect(eventTypesOf(denied, hook.id)).toEqual([]);
  const message = watcher.events().find((entry) => entry.event.entityId === hook.id);
  expect(message.event.payload).toEqual({});
  expect(JSON.stringify(watcher.messages)).not.toContain(hook.signingSecret);
  expect(JSON.stringify(watcher.messages)).not.toContain(bot.credentials.userToken);
});
