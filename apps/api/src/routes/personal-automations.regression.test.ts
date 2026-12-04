// Personal rules belong to the actor: saving, checking references, Simular and the run stats.
// Running rules after events is the worker's job (apps/worker/src/personal-automations.test.ts).
import { events } from '@rr/db';
import { newId, type PersonalAutomationBody, type PersonalAutomationTrigger } from '@rr/shared';
import { count, sql } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { applyPersonalAutomation } from '../commands/personal-automation-apply.js';
import { userActor } from '../commands/users.js';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let testApp: TestApp;
let cookies: Record<string, string>;
let boardId: string;
let projectId: string;
let doneId: string;
let memberId: string;
let workingId: string;
let memberUser: TestUser;
let tags: string[];

async function call(
  who: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
) {
  const response = await testApp.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: cookies[who] ? { cookie: cookies[who] } : {},
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return response;
}
const rule = (
  trigger: PersonalAutomationTrigger = 'timer_started',
  actions: PersonalAutomationBody['actions'] = [{ kind: 'add_tags', tagIds: [tags[0]!] }],
): PersonalAutomationBody => ({
  name: 'My task rule',
  description: '',
  isEnabled: true,
  trigger,
  actorScope: 'me',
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
  actions,
});
async function save(who: string, body = rule()) {
  const response = await call(who, 'POST', '/me/automations', body);
  expect(response.statusCode, response.body).toBe(201);
  return response.json();
}
async function task() {
  const response = await call('member', 'POST', '/tasks', {
    boardId,
    projectId,
    title: 'Personal automation task',
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json();
}
async function tagIds(number: number): Promise<string[]> {
  const response = await call('member', 'GET', `/tasks/${number}`);
  return response
    .json()
    .tags.map((tag: { id: string }) => tag.id)
    .sort();
}
beforeAll(async () => {
  testApp = await buildTestApp();
  const { admin, member } = await seedCompany(testApp.db);
  memberId = member.id;
  memberUser = member;
  const other = await seedCompany(testApp.db);
  const guest = await createTestUser(testApp.db, admin, { role: 'guest', name: 'Guest' });
  cookies = {
    admin: await loginAs(testApp.app, admin),
    member: await loginAs(testApp.app, member),
    other: await loginAs(testApp.app, other.admin),
    guest: await loginAs(testApp.app, guest),
  };
  const board = await call('admin', 'POST', '/boards', {
    name: 'Personal rules',
    memberIds: [member.id],
  });
  boardId = board.json().id;
  projectId = await createTestProject(testApp.db, admin);
  for (const [name, timeBehaviour, isAborted] of [
    ['Trabalhando', 'counting', false],
    ['Pausado', 'paused', false],
    ['Entregue', 'done', false],
    ['Abortado', 'done', true],
  ] as const) {
    const response = await call('admin', 'POST', `/boards/${boardId}/stages`, {
      name,
      timeBehaviour,
      isAborted,
    });
    expect(response.statusCode, response.body).toBe(201);
    if (name === 'Entregue') doneId = response.json().id;
    if (name === 'Trabalhando') workingId = response.json().id;
  }
  tags = [];
  for (const name of ['Played', 'Paused', 'Finished', 'Unrelated']) {
    const response = await call('admin', 'POST', '/tags', { name });
    expect(response.statusCode).toBe(201);
    tags.push(response.json().id);
  }
});
afterAll(async () => {
  await testApp?.close();
});
beforeEach(async () => {
  for (const who of ['admin', 'member', 'guest']) {
    const response = await call(who, 'GET', '/me/automations');
    expect(response.statusCode, response.body).toBe(200);
    for (const automation of response.json().items)
      expect((await call(who, 'DELETE', `/me/automations/${automation.id}`)).statusCode).toBe(200);
  }
});

test('only the owner can list, change, or delete a personal rule, even across administrators', async () => {
  const own = await save('member');
  expect((await call('member', 'GET', '/me/automations')).json().items).toHaveLength(1);
  for (const who of ['admin', 'other', 'guest']) {
    expect((await call(who, 'GET', '/me/automations')).json().items).toEqual([]);
    expect((await call(who, 'PUT', `/me/automations/${own.id}`, rule())).statusCode).toBe(404);
    expect((await call(who, 'DELETE', `/me/automations/${own.id}`)).statusCode).toBe(404);
  }
  expect((await call('anonymous', 'GET', '/me/automations')).statusCode).toBe(401);
  const edited = await call('member', 'PUT', `/me/automations/${own.id}`, {
    ...rule(),
    name: 'Changed',
    isEnabled: false,
  });
  expect(edited.json()).toMatchObject({ name: 'Changed', isEnabled: false });
});

test('rejects foreign tags, hidden board conditions, owner overrides, empty actions, and unknown triggers', async () => {
  const foreignTag = (await call('other', 'POST', '/tags', { name: 'Other tenant tag' })).json().id;
  expect(
    (
      await call(
        'member',
        'POST',
        '/me/automations',
        rule('timer_started', [{ kind: 'add_tags', tagIds: [foreignTag] }]),
      )
    ).statusCode,
  ).toBe(404);
  const hiddenBoard = (
    await call('other', 'POST', '/boards', { name: 'Other tenant board' })
  ).json().id;
  expect(
    (
      await call('member', 'POST', '/me/automations', {
        ...rule(),
        conditions: { ...rule().conditions, boardId: hiddenBoard },
      })
    ).statusCode,
  ).toBe(404);
  for (const body of [
    { ...rule(), userId: hiddenBoard },
    { ...rule(), actions: [] },
    { ...rule(), trigger: 'anything' },
  ])
    expect((await call('member', 'POST', '/me/automations', body)).statusCode).toBe(400);
});

test('project and type conditions are saved with the board condition', async () => {
  const client = (await call('admin', 'POST', '/clients', { name: 'Rule client' })).json();
  const project = (
    await call('admin', 'POST', '/projects', { clientId: client.id, name: 'Rule project' })
  ).json();
  const type = (await call('admin', 'POST', '/task-types', { name: 'Rule type' })).json();
  const saved = await save('member', {
    ...rule(),
    conditions: { ...rule().conditions, boardId, projectId: project.id, taskTypeId: type.id },
  });
  expect(saved.conditions).toMatchObject({ projectId: project.id, taskTypeId: type.id });
});

test('the report view names the owner, event, ordered action and tag', async () => {
  const saved = await save('member');
  const { rows } = await testApp.db.execute(
    sql`SELECT automation, trigger_event, action_order, action, tag FROM report_personal_automations WHERE automation_id = ${saved.id}`,
  );
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        automation: 'My task rule',
        trigger_event: 'Ativar play',
        action_order: 1,
        action: 'Adicionar tags',
        tag: 'Played',
      }),
    ]),
  );
});

test('an existing rule can be disabled after its board becomes inaccessible', async () => {
  const board = (
    await call('admin', 'POST', '/boards', { name: 'Access may change', memberIds: [memberId] })
  ).json();
  const body = { ...rule(), conditions: { ...rule().conditions, boardId: board.id } };
  const saved = await save('member', body);
  expect(
    (await call('admin', 'DELETE', `/boards/${board.id}/members/${memberId}`)).statusCode,
  ).toBeLessThan(300);
  const disabled = await call('member', 'PUT', `/me/automations/${saved.id}`, {
    ...body,
    isEnabled: false,
  });
  expect(disabled.statusCode, disabled.body).toBe(200);
  expect((await call('member', 'POST', '/me/automations', body)).statusCode).toBe(404);
});

test('OpenAPI exposes the personal rule builder without request transforms breaking export', async () => {
  const response = await call('anonymous', 'GET', '/openapi.json');
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().paths['/api/v1/me/automations']).toHaveProperty('post');
});

test('OpenAPI exposes Simular', async () => {
  const response = await call('anonymous', 'GET', '/openapi.json');
  expect(response.json().paths['/api/v1/me/automations/simulate']).toHaveProperty('post');
});

test('who acts and the trigger column are checked against the trigger', async () => {
  const invalid = [
    // Play and pause are the owner's own timer: nobody else can start them.
    { ...rule('timer_started'), actorScope: 'others' },
    // A column trigger needs its column, and only it may have one.
    rule('task_moved_to_stage'),
    { ...rule('task_created'), triggerStageId: workingId },
  ];
  for (const body of invalid)
    expect((await call('member', 'POST', '/me/automations', body)).statusCode).toBe(400);
  const saved = await save('member', {
    ...rule('task_moved_to_stage'),
    actorScope: 'anyone',
    triggerStageId: workingId,
  });
  expect(saved).toMatchObject({ actorScope: 'anyone', triggerStageId: workingId });
  expect(saved).not.toHaveProperty('userId');
});

test('a column of a board the person cannot see is refused in the trigger and in the actions', async () => {
  const hidden = (await call('admin', 'POST', '/boards', { name: 'Admin only' })).json();
  const hiddenStage = (
    await call('admin', 'POST', `/boards/${hidden.id}/stages`, {
      name: 'Secreta',
      timeBehaviour: 'counting',
    })
  ).json().id;
  const asTrigger = { ...rule('task_moved_to_stage'), triggerStageId: hiddenStage };
  const asAction = rule('task_created', [{ kind: 'move_to_stage', stageId: hiddenStage }]);
  for (const body of [asTrigger, asAction])
    expect((await call('member', 'POST', '/me/automations', body)).statusCode).toBe(404);
});

describe('Simular', () => {
  const simulate = (who: string, body: object) =>
    call(who, 'POST', '/me/automations/simulate', body);
  const eventCount = async () => (await testApp.db.select({ n: count() }).from(events))[0]!.n;

  test('says what each action would do and changes nothing', async () => {
    const created = await task();
    await call('member', 'PUT', `/tasks/${created.number}/tags`, { tagIds: [tags[1]] });
    const before = await eventCount();
    const response = await simulate('member', {
      taskNumber: created.number,
      rule: rule('task_created', [
        { kind: 'add_tags', tagIds: [tags[0]!] },
        { kind: 'add_tags', tagIds: [tags[1]!] },
        { kind: 'move_to_stage', stageId: workingId },
      ]),
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({
      conditionsMatch: true,
      actions: [
        { position: 0, kind: 'add_tags', outcome: 'would_change', reason: null },
        { position: 1, kind: 'add_tags', outcome: 'no_change', reason: null },
        { position: 2, kind: 'move_to_stage', outcome: 'would_change', reason: null },
      ],
    });
    expect(await tagIds(created.number)).toEqual([tags[1]!]);
    expect(await eventCount()).toBe(before);
  });

  test('reports conditions that do not hold, and actions that cannot act, with their reason', async () => {
    const created = await task();
    const unmet = await simulate('member', {
      taskNumber: created.number,
      rule: { ...rule('task_created'), conditions: { ...rule().conditions, urgency: 'urgent' } },
    });
    expect(unmet.json()).toEqual({ conditionsMatch: false, actions: [] });

    const otherBoard = (
      await call('admin', 'POST', '/boards', { name: 'Another board', memberIds: [memberId] })
    ).json();
    const otherStage = (
      await call('admin', 'POST', `/boards/${otherBoard.id}/stages`, {
        name: 'Fila',
        timeBehaviour: 'paused',
      })
    ).json().id;
    const skipped = await simulate('member', {
      taskNumber: created.number,
      rule: rule('task_created', [{ kind: 'move_to_stage', stageId: otherStage }]),
    });
    expect(skipped.json().actions).toEqual([
      { position: 0, kind: 'move_to_stage', outcome: 'skipped', reason: 'not_applicable' },
    ]);
  });

  test('a task the person cannot see is not found', async () => {
    const hidden = (await call('admin', 'POST', '/boards', { name: 'Hidden for Simular' })).json();
    const secret = (
      await call('admin', 'POST', '/tasks', { boardId: hidden.id, projectId, title: 'Secret' })
    ).json();
    const response = await simulate('member', { taskNumber: secret.number, rule: rule() });
    expect(response.statusCode).toBe(404);
  });
});

test('the list shows how often each rule ran in the last 30 days and its latest problem', async () => {
  const saved = await save(
    'member',
    rule('task_created', [
      { kind: 'add_tags', tagIds: [tags[0]!] },
      { kind: 'move_to_stage', stageId: doneId },
    ]),
  );
  const first = await task();
  // On another board, Entregue is not a column of the task's board: that action is a problem.
  const elsewhere = (
    await call('admin', 'POST', '/boards', { name: 'Elsewhere', memberIds: [memberId] })
  ).json();
  const second = (
    await call('member', 'POST', '/tasks', {
      boardId: elsewhere.id,
      projectId,
      title: 'Elsewhere task',
    })
  ).json();
  const ctx = { actor: userActor(memberUser), now: new Date() };
  for (const created of [first, second])
    await executeCommand(testApp.db, ctx, applyPersonalAutomation, {
      automationId: saved.id,
      taskId: created.id,
      triggerEventId: newId(),
    });
  const [listed] = (await call('member', 'GET', '/me/automations')).json().items;
  expect(listed.stats).toMatchObject({
    runsLast30Days: 2,
    lastTaskNumber: second.number,
    problemsLast30Days: 1,
    lastProblem: { reason: 'not_applicable', taskNumber: second.number },
  });
  expect(listed.stats.lastRanAt).not.toBeNull();
});
