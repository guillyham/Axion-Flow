// Automações › Criar em outro quadro, and the task's Planejamento (docs/design/automations/
// cross-board-chain.md): who may read and change a board's rules, what saving checks (the column,
// the target, the saver's permission there), Simular, the Planejamento rows and who may fill them
// in, the board a task may choose instead of the rule's, the person picked for each step and how
// the rule assigns them, and what the Registro of both tasks says after a run. The worker side (every run path, loop
// limits) is in apps/worker/src/board-automations.test.ts.
import {
  boardAutomations,
  boardMembers,
  events,
  taskPlannedEstimates,
  tasks,
  users,
  type Db,
} from '@rr/db';
import { localDate, permissionKeyList, type BoardAutomationBody } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { applyBoardAutomation } from '../commands/board-automation-apply.js';
import { executeCommand } from '../commands/bus.js';
import { userActor } from '../commands/users.js';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let outsider: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'outsider', string>;
type Who = keyof typeof cookies;
type Reply = { status: number; body: any };

const spec = { boardId: '', planningId: '', deliveredId: '' };
let sprintId = '';
let olderSprintId = '';
let projectId = '';
const types = { spec: '', web: '', review: '', test: '', other: '' };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}
async function ok(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

/** The calendar day `days` from the test clock's today, in the company's zone. */
function dayFromToday(days: number): string {
  return localDate(new Date(t.clock.now().getTime() + days * 86_400_000), 'America/Sao_Paulo');
}

function rule(extra: Partial<BoardAutomationBody> = {}): BoardAutomationBody {
  return {
    name: 'Especificação pronta → Sprint',
    isEnabled: true,
    triggerStageId: spec.deliveredId,
    taskTypeId: types.spec,
    targetMode: 'current_sprint',
    targetNameStem: 'Sprint',
    targetBoardId: null,
    createdTypeId: types.web,
    missingEstimatePolicy: 'create_and_warn',
    ...extra,
  };
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Olga de Fora' });
  for (const [who, user] of Object.entries({ admin, member, outsider }))
    cookies[who as Who] = await loginAs(app, user);

  for (const [key, name] of [
    ['spec', 'Especificação'],
    ['web', 'Implementação Web'],
    ['review', 'Revisar o código'],
    ['test', 'Testar funcionalidade'],
    ['other', 'Correção'],
  ] as const)
    types[key] = (await ok('admin', 'POST', '/task-types', { name })).id;
  const client = await ok('admin', 'POST', '/clients', { name: 'Cliente Exemplo' });
  projectId = (await ok('admin', 'POST', '/projects', { clientId: client.id, name: 'Portal' })).id;

  spec.boardId = (
    await ok('admin', 'POST', '/boards', { name: 'Especificação', memberIds: [member.id] })
  ).id;
  spec.planningId = (
    await ok('admin', 'POST', `/boards/${spec.boardId}/stages`, {
      name: 'Em planejamento',
      timeBehaviour: 'counting',
    })
  ).id;
  spec.deliveredId = (
    await ok('admin', 'POST', `/boards/${spec.boardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).id;
  sprintId = (
    await ok('admin', 'POST', '/boards', {
      name: 'Sprint 161',
      isSprint: true,
      sprintStartsOn: dayFromToday(-2),
      sprintEndsOn: dayFromToday(9),
      memberIds: [member.id],
    })
  ).id;
  olderSprintId = (
    await ok('admin', 'POST', '/boards', { name: 'Sprint 150', memberIds: [member.id] })
  ).id;
  await ok('admin', 'PUT', `/boards/${sprintId}/chain-rules`, {
    rules: [
      {
        triggerTypeId: types.web,
        followups: [
          { typeId: types.review, maxDurationMinutes: null },
          { typeId: types.test, maxDurationMinutes: null },
        ],
      },
    ],
  });
});

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  const listed = await ok('admin', 'GET', `/boards/${spec.boardId}/automations`);
  for (const each of listed.items) await ok('admin', 'DELETE', `/board-automations/${each.id}`);
});

describe('a board’s rules', () => {
  test('an admin adds one: it says where it goes today, the tasks it creates and who it acts as', async () => {
    const saved = await call('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());

    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({
      boardId: spec.boardId,
      savedBy: { id: admin.id, name: admin.name },
      targetToday: { id: sprintId, name: 'Sprint 161', sprintStartsOn: dayFromToday(-2) },
      rows: [
        { typeId: types.web, typeName: 'Implementação Web', role: 'created' },
        { typeId: types.review, typeName: 'Revisar o código', role: 'followup' },
        { typeId: types.test, typeName: 'Testar funcionalidade', role: 'followup' },
      ],
      stats: { runsLast30Days: 0, problemsLast30Days: 0 },
    });
    const listed = await ok('member', 'GET', `/boards/${spec.boardId}/automations`);
    expect(listed.items.map((each: { id: string }) => each.id)).toEqual([saved.body.id]);
  });

  test('someone who sees the board but does not administer it may not add one; a stranger gets 404', async () => {
    expect(
      (await call('member', 'POST', `/boards/${spec.boardId}/automations`, rule())).status,
    ).toBe(403);
    expect((await call('outsider', 'GET', `/boards/${spec.boardId}/automations`)).status).toBe(404);
  });

  test('a column of another board, or no board of that name today, is refused', async () => {
    const otherColumn = (await ok('admin', 'GET', `/boards/${sprintId}`)).stages[0].id;
    const wrongColumn = await call(
      'admin',
      'POST',
      `/boards/${spec.boardId}/automations`,
      rule({ triggerStageId: otherColumn }),
    );
    expect(wrongColumn.status).toBe(400);
    const noBoard = await call(
      'admin',
      'POST',
      `/boards/${spec.boardId}/automations`,
      rule({ targetNameStem: 'Release' }),
    );
    expect(noBoard.body.error.code).toBe('no_target_board');
  });

  test('saving again makes the saver the one it acts as; the switch keeps them', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    // The member becomes an admin of the board (and so may change its rules).
    await ok('admin', 'DELETE', `/boards/${spec.boardId}/members/${member.id}`);
    await ok('admin', 'POST', `/boards/${spec.boardId}/members`, {
      userId: member.id,
      isAdmin: true,
    });

    const changed = await ok(
      'member',
      'PUT',
      `/board-automations/${saved.id}`,
      rule({ name: 'Pronta → Sprint' }),
    );
    expect(changed).toMatchObject({ name: 'Pronta → Sprint', savedBy: { id: member.id } });
    const switched = await ok('admin', 'PUT', `/board-automations/${saved.id}/enabled`, {
      isEnabled: false,
    });
    expect(switched).toMatchObject({ isEnabled: false, savedBy: { id: member.id } });
    const [updated] = await db
      .select()
      .from(events)
      .where(and(eq(events.type, 'board.automation_updated'), eq(events.actorId, member.id)));
    expect(updated?.payload).toMatchObject({
      automationId: saved.id,
      before: { name: 'Especificação pronta → Sprint', savedBy: admin.id },
      after: { name: 'Pronta → Sprint', savedBy: member.id },
    });
  });
});

describe('Simular', () => {
  test('without a task: where it goes today and the tasks it creates', async () => {
    const preview = await ok('member', 'POST', `/boards/${spec.boardId}/automations/preview`, {
      rule: rule(),
    });
    expect(preview).toMatchObject({
      target: { name: 'Sprint 161' },
      targetStageName: 'Backlog',
      rows: [
        { typeName: 'Implementação Web' },
        { typeName: 'Revisar o código' },
        { typeName: 'Testar funcionalidade' },
      ],
      task: null,
    });
  });

  // Regression (owner report 2026-12-03): a new rule with only "Sprint" chosen said "Hoje: nenhum
  // quadro com esse nome", because where it goes was asked only once the created type was chosen.
  test('without the created type yet: where it goes today, and no tasks', async () => {
    const preview = await ok('member', 'POST', `/boards/${spec.boardId}/automations/preview`, {
      rule: { ...rule(), createdTypeId: null },
    });
    expect(preview).toMatchObject({ target: { name: 'Sprint 161' }, rows: [], task: null });
  });

  test('Simular with a task still needs the created type', async () => {
    const task = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Sem tipo criado',
      typeId: types.spec,
    });
    const refused = await call('member', 'POST', `/boards/${spec.boardId}/automations/preview`, {
      rule: { ...rule(), createdTypeId: null },
      taskNumber: task.number,
    });
    expect(refused.status).toBe(400);
  });

  test('with a task: its planned hours, and what the rule would come to', async () => {
    const task = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Cadastro de lembretes',
      typeId: types.spec,
    });
    await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    await ok('member', 'PUT', `/tasks/${task.number}/planned-estimates/${types.web}`, {
      estimateMinutes: 120,
    });

    const missing = await ok('member', 'POST', `/boards/${spec.boardId}/automations/preview`, {
      rule: rule({ missingEstimatePolicy: 'skip_and_warn' }),
      taskNumber: task.number,
    });
    expect(
      missing.rows.map((row: { estimateMinutes: number | null }) => row.estimateMinutes),
    ).toEqual([120, null, null]);
    expect(missing.task).toMatchObject({
      conditionsMatch: true,
      wouldCreate: false,
      reason: 'missing_estimate',
    });

    const created = await ok('member', 'POST', `/boards/${spec.boardId}/automations/preview`, {
      rule: rule(),
      taskNumber: task.number,
    });
    expect(created.task).toMatchObject({ wouldCreate: true, reason: null });

    const otherType = await ok('member', 'POST', `/boards/${spec.boardId}/automations/preview`, {
      rule: rule({ taskTypeId: types.other }),
      taskNumber: task.number,
    });
    expect(otherType.task).toMatchObject({ conditionsMatch: false, wouldCreate: false });
  });
});

describe('Planejamento', () => {
  test('shows only where a rule applies, with the rule’s rows in order', async () => {
    await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const specTask = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Com planejamento',
      typeId: types.spec,
    });
    const otherTask = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Sem planejamento',
      typeId: types.other,
    });

    const planning = await ok('member', 'GET', `/tasks/${specTask.number}/planning`);
    expect(planning).toMatchObject({
      canEdit: true,
      lastChange: null,
      groups: [
        {
          automationName: 'Especificação pronta → Sprint',
          targetMode: 'current_sprint',
          target: { name: 'Sprint 161' },
          rows: [
            { typeId: types.web, role: 'created', estimateMinutes: null },
            { typeId: types.review, role: 'followup', estimateMinutes: null },
            { typeId: types.test, role: 'followup', estimateMinutes: null },
          ],
        },
      ],
    });
    expect((await ok('member', 'GET', `/tasks/${otherTask.number}/planning`)).groups).toEqual([]);
  });

  test('hours are set, changed and cleared per type; each change goes to the Registro', async () => {
    await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const task = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Horas da planning',
      typeId: types.spec,
    });
    const path = `/tasks/${task.number}/planned-estimates/${types.review}`;

    await ok('member', 'PUT', path, { estimateMinutes: 60 });
    await ok('admin', 'PUT', path, { estimateMinutes: 90 });
    const cleared = await ok('member', 'PUT', path, { estimateMinutes: null });

    expect(cleared.groups[0].rows[1].estimateMinutes).toBeNull();
    const log = await ok('member', 'GET', `/tasks/${task.number}/log`);
    const changes = log.items
      .filter((entry: { type: string }) => entry.type === 'task.planned_estimate_set')
      .map((entry: { actor: { id: string }; data: object }) => [entry.actor.id, entry.data]);
    expect(changes).toEqual([
      [member.id, { taskTypeId: types.review, before: 90, after: null }],
      [admin.id, { taskTypeId: types.review, before: 60, after: 90 }],
      [member.id, { taskTypeId: types.review, before: null, after: 60 }],
    ]);
  });

  test('a type no rule creates is refused, never free text', async () => {
    await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const task = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Tipo errado',
      typeId: types.spec,
    });
    const refused = await call(
      'member',
      'PUT',
      `/tasks/${task.number}/planned-estimates/${types.other}`,
      {
        estimateMinutes: 60,
      },
    );
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('invalid_planned_type');
  });

  test('a follower reads it but may not change it', async () => {
    await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Só seguindo',
      typeId: types.spec,
    });
    await ok('admin', 'POST', `/tasks/${task.number}/followers`, { userId: outsider.id });

    const planning = await ok('outsider', 'GET', `/tasks/${task.number}/planning`);
    expect(planning.canEdit).toBe(false);
    const refused = await call(
      'outsider',
      'PUT',
      `/tasks/${task.number}/planned-estimates/${types.web}`,
      {
        estimateMinutes: 60,
      },
    );
    expect(refused.status).toBe(403);
  });
});

/** A spec task the board rule acts on, and that rule. */
async function plannedTask(title: string) {
  const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
  const task = await ok('member', 'POST', '/tasks', {
    boardId: spec.boardId,
    projectId,
    title,
    typeId: types.spec,
  });
  return { ruleId: saved.id as string, task };
}

/** Delivers the task and runs the rule on it, as the worker would; the created task's id. */
async function deliverAndRunRule(ruleId: string, task: { id: string; number: number }) {
  await ok('member', 'POST', `/tasks/${task.number}/move`, { stageId: spec.deliveredId });
  const [moved] = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, task.id), eq(events.type, 'task.moved')));
  const { result } = await executeCommand(
    db,
    { actor: userActor(admin), now: t.clock.now(), causationId: moved!.id, automationId: ruleId },
    applyBoardAutomation,
    { automationId: ruleId, taskId: task.id, triggerEventId: moved!.id },
  );
  return result!.createdTaskId!;
}

describe('Planejamento’s board', () => {
  test('a task chooses another board for itself, and gives the choice back to the rule', async () => {
    const { ruleId, task } = await plannedTask('Vai para outra sprint');
    const path = `/tasks/${task.number}/planned-targets/${ruleId}`;

    const chosen = await ok('member', 'PUT', path, { boardId: olderSprintId });

    expect(chosen.groups[0]).toMatchObject({
      target: { id: olderSprintId, name: 'Sprint 150' },
      ruleTarget: { id: sprintId, name: 'Sprint 161' },
      chosenBoardId: olderSprintId,
      // Sprint 150 has no Tarefas seguintes for Implementação Web.
      rows: [{ typeId: types.web, role: 'created' }],
    });
    const simulated = await ok('member', 'POST', `/boards/${spec.boardId}/automations/preview`, {
      rule: rule(),
      taskNumber: task.number,
      automationId: ruleId,
    });
    expect(simulated.target).toMatchObject({ id: olderSprintId });

    const back = await ok('member', 'PUT', path, { boardId: null });
    expect(back.groups[0]).toMatchObject({
      target: { id: sprintId },
      chosenBoardId: null,
    });
    const log = await ok('member', 'GET', `/tasks/${task.number}/log`);
    const changes = log.items
      .filter((entry: { type: string }) => entry.type === 'task.planned_target_set')
      .map((entry: { data: object }) => entry.data);
    expect(changes).toEqual([
      {
        automationId: ruleId,
        before: olderSprintId,
        after: null,
        automationName: 'Especificação pronta → Sprint',
        beforeBoardName: 'Sprint 150',
        afterBoardName: null,
      },
      {
        automationId: ruleId,
        before: null,
        after: olderSprintId,
        automationName: 'Especificação pronta → Sprint',
        beforeBoardName: null,
        afterBoardName: 'Sprint 150',
      },
    ]);
  });

  test('the rule’s own board, a board out of sight and a rule of another task are refused', async () => {
    const { ruleId, task } = await plannedTask('Escolhas recusadas');
    const hidden = await ok('admin', 'POST', '/boards', { name: 'Diretoria' });
    const path = `/tasks/${task.number}/planned-targets/${ruleId}`;

    const ownBoard = await call('member', 'PUT', path, { boardId: spec.boardId });
    expect(ownBoard.body.error.code).toBe('invalid_planned_target');
    expect((await call('member', 'PUT', path, { boardId: hidden.id })).status).toBe(404);
    const otherType = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Sem regra',
      typeId: types.other,
    });
    const noRule = await call(
      'member',
      'PUT',
      `/tasks/${otherType.number}/planned-targets/${ruleId}`,
      { boardId: olderSprintId },
    );
    expect(noRule.body.error.code).toBe('invalid_planned_target');
  });

  test('once the rule created its task, where it went is a record that no longer changes', async () => {
    const { ruleId, task } = await plannedTask('Já foi criada');
    const path = `/tasks/${task.number}/planned-targets/${ruleId}`;
    await ok('member', 'PUT', path, { boardId: olderSprintId });
    const createdTaskId = await deliverAndRunRule(ruleId, task);

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    const created = await db.select().from(tasks).where(eq(tasks.id, createdTaskId));
    expect(planning.groups[0].createdTask).toEqual({
      number: created[0]!.number,
      boardName: 'Sprint 150',
      projectName: 'Portal',
    });
    const refused = await call('member', 'PUT', path, { boardId: null });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('planned_target_locked');
  });

  test('once the rule created its task, its hours are a record too', async () => {
    const { ruleId, task } = await plannedTask('Horas já usadas');
    const path = `/tasks/${task.number}/planned-estimates/${types.web}`;
    await ok('member', 'PUT', path, { estimateMinutes: 120 });
    await deliverAndRunRule(ruleId, task);

    const changed = await call('member', 'PUT', path, { estimateMinutes: 60 });
    const cleared = await call('member', 'PUT', path, { estimateMinutes: null });

    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe('planned_estimate_locked');
    expect(cleared.body.error.code).toBe('planned_estimate_locked');
    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(planning.groups[0].rows[0]).toMatchObject({ typeId: types.web, estimateMinutes: 120 });
  });

  test('a follower may not choose', async () => {
    const { ruleId, task } = await plannedTask('Seguidor não escolhe');
    await ok('member', 'POST', `/tasks/${task.number}/followers`, { userId: outsider.id });

    const refused = await call(
      'outsider',
      'PUT',
      `/tasks/${task.number}/planned-targets/${ruleId}`,
      {
        boardId: olderSprintId,
      },
    );
    expect(refused.status).toBe(403);
  });
});

describe('Planejamento’s project', () => {
  let webProjectId = '';
  let hiddenProjectId = '';

  beforeAll(async () => {
    const client = await ok('admin', 'POST', '/clients', { name: 'Cliente da Web' });
    webProjectId = (
      await ok('admin', 'POST', '/projects', { clientId: client.id, name: 'web build 01' })
    ).id;
    hiddenProjectId = (
      await ok('admin', 'POST', '/projects', { clientId: client.id, name: 'Diretoria' })
    ).id;
    await ok('admin', 'PATCH', `/projects/${hiddenProjectId}`, {
      isVisibleToEveryone: false,
      viewerUserIds: [admin.id],
    });
  });

  const projectPath = (number: number, ruleId: string) =>
    `/tasks/${number}/planned-projects/${ruleId}`;

  test('a task chooses the project of the rule’s task, and gives the choice back to its own', async () => {
    const { ruleId, task } = await plannedTask('Projeto da web');
    const before = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(before.groups[0].chosenProject).toBeNull();

    const chosen = await ok('member', 'PUT', projectPath(task.number, ruleId), {
      projectId: webProjectId,
    });
    expect(chosen.groups[0].chosenProject).toEqual({ id: webProjectId, name: 'web build 01' });

    const back = await ok('member', 'PUT', projectPath(task.number, ruleId), { projectId: null });
    expect(back.groups[0].chosenProject).toBeNull();
    const log = await ok('member', 'GET', `/tasks/${task.number}/log`);
    const changes = log.items
      .filter((entry: { type: string }) => entry.type === 'task.planned_project_set')
      .map((entry: { data: object }) => entry.data);
    expect(changes).toEqual([
      {
        automationId: ruleId,
        before: webProjectId,
        after: null,
        automationName: 'Especificação pronta → Sprint',
        beforeProjectName: 'web build 01',
        afterProjectName: null,
      },
      {
        automationId: ruleId,
        before: null,
        after: webProjectId,
        automationName: 'Especificação pronta → Sprint',
        beforeProjectName: null,
        afterProjectName: 'web build 01',
      },
    ]);
  });

  test('choosing the same project again changes nothing and writes nothing', async () => {
    const { ruleId, task } = await plannedTask('Mesmo projeto');
    await ok('member', 'PUT', projectPath(task.number, ruleId), { projectId: webProjectId });
    await ok('member', 'PUT', projectPath(task.number, ruleId), { projectId: webProjectId });
    await ok('member', 'PUT', projectPath(task.number, ruleId), { projectId: null });
    await ok('member', 'PUT', projectPath(task.number, ruleId), { projectId: null });

    const written = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, task.id), eq(events.type, 'task.planned_project_set')));
    expect(written).toHaveLength(2);
  });

  test('a project out of sight answers 404; a rule that does not act on the task is refused', async () => {
    const { ruleId, task } = await plannedTask('Projeto escondido');

    const hidden = await call('member', 'PUT', projectPath(task.number, ruleId), {
      projectId: hiddenProjectId,
    });
    expect(hidden.status).toBe(404);
    const otherType = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Sem regra',
      typeId: types.other,
    });
    const noRule = await call('member', 'PUT', projectPath(otherType.number, ruleId), {
      projectId: webProjectId,
    });
    expect(noRule.status).toBe(422);
    expect(noRule.body.error.code).toBe('invalid_planned_project');
  });

  test('a follower may not choose', async () => {
    const { ruleId, task } = await plannedTask('Seguidor não escolhe projeto');
    await ok('member', 'POST', `/tasks/${task.number}/followers`, { userId: outsider.id });

    const refused = await call('outsider', 'PUT', projectPath(task.number, ruleId), {
      projectId: webProjectId,
    });
    expect(refused.status).toBe(403);
  });

  test('the rule’s task takes the chosen project, and its next steps take it from their main task', async () => {
    const { ruleId, task } = await plannedTask('Dev no projeto da web');
    await ok('member', 'PUT', projectPath(task.number, ruleId), { projectId: webProjectId });

    const createdId = await deliverAndRunRule(ruleId, task);

    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    expect(created!.projectId).toBe(webProjectId);
    const createdTask = await ok('member', 'GET', `/tasks/${created!.number}`);
    const [review, testStep] = createdTask.chain.followups;
    const reviewTask = await ok('member', 'POST', `/followups/${review.id}/create`);
    const testTask = await ok('member', 'POST', `/followups/${testStep.id}/create`);
    expect(reviewTask.projectId).toBe(webProjectId);
    expect(testTask.projectId).toBe(webProjectId);
  });

  test('a project chosen that the rule’s saver cannot see makes the run create nothing, as not allowed', async () => {
    // The member becomes an admin of the board, saves the rule, and so is who it acts as; the
    // project is one only the company admin sees.
    await ok('admin', 'DELETE', `/boards/${spec.boardId}/members/${member.id}`);
    await ok('admin', 'POST', `/boards/${spec.boardId}/members`, {
      userId: member.id,
      isAdmin: true,
    });
    try {
      const saved = await ok('member', 'POST', `/boards/${spec.boardId}/automations`, rule());
      const task = await ok('admin', 'POST', '/tasks', {
        boardId: spec.boardId,
        projectId,
        title: 'Projeto que a regra não vê',
        typeId: types.spec,
      });
      await ok('admin', 'PUT', projectPath(task.number, saved.id), {
        projectId: hiddenProjectId,
      });
      await ok('admin', 'POST', `/tasks/${task.number}/move`, { stageId: spec.deliveredId });
      const [moved] = await db
        .select()
        .from(events)
        .where(and(eq(events.entityId, task.id), eq(events.type, 'task.moved')));

      const { result } = await executeCommand(
        db,
        {
          actor: userActor(member),
          now: t.clock.now(),
          causationId: moved!.id,
          automationId: saved.id,
        },
        applyBoardAutomation,
        { automationId: saved.id, taskId: task.id, triggerEventId: moved!.id },
      );

      expect(result).toEqual({ createdTaskId: null, reason: 'not_allowed' });
    } finally {
      await ok('admin', 'DELETE', `/boards/${spec.boardId}/members/${member.id}`);
      await ok('admin', 'POST', `/boards/${spec.boardId}/members`, { userId: member.id });
    }
  });

  test('without a choice the rule’s task stays in the source task’s project', async () => {
    const { ruleId, task } = await plannedTask('Fica no projeto de origem');

    const createdId = await deliverAndRunRule(ruleId, task);

    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    expect(created!.projectId).toBe(projectId);
  });

  test('once the rule created its task, the project it went to is a record that no longer changes', async () => {
    const { ruleId, task } = await plannedTask('Projeto já usado');
    await ok('member', 'PUT', projectPath(task.number, ruleId), { projectId: webProjectId });
    await deliverAndRunRule(ruleId, task);

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(planning.groups[0].createdTask).toMatchObject({ projectName: 'web build 01' });
    const refused = await call('member', 'PUT', projectPath(task.number, ruleId), {
      projectId: null,
    });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('planned_project_locked');
  });
});

describe('Planejamento’s title', () => {
  const titlePath = (number: number, ruleId: string) => `/tasks/${number}/planned-titles/${ruleId}`;
  const source = '[ESPECIFICAR] Tratar RG no campo "InscricaoEstadualTomador" NFSe';
  const sprintTitle = 'Tratar RG no campo "InscricaoEstadualTomador" NFSe';

  test('a task gives the rule’s task another title, and clearing it gives back its own', async () => {
    const { ruleId, task } = await plannedTask(source);
    const before = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(before.groups[0].chosenTitle).toBeNull();

    const chosen = await ok('member', 'PUT', titlePath(task.number, ruleId), {
      title: sprintTitle,
    });
    expect(chosen.groups[0].chosenTitle).toBe(sprintTitle);

    const cleared = await ok('member', 'PUT', titlePath(task.number, ruleId), { title: null });
    expect(cleared.groups[0].chosenTitle).toBeNull();
    const log = await ok('member', 'GET', `/tasks/${task.number}/log`);
    const changes = log.items
      .filter((entry: { type: string }) => entry.type === 'task.planned_title_set')
      .map((entry: { data: object }) => entry.data);
    expect(changes).toEqual([
      {
        automationId: ruleId,
        before: sprintTitle,
        after: null,
        automationName: 'Especificação pronta → Sprint',
      },
      {
        automationId: ruleId,
        before: null,
        after: sprintTitle,
        automationName: 'Especificação pronta → Sprint',
      },
    ]);
  });

  test('the title is cleaned; an empty one, or the task’s own, gives back the task’s title', async () => {
    const { ruleId, task } = await plannedTask(source);

    const spaced = await ok('member', 'PUT', titlePath(task.number, ruleId), {
      title: `  ${sprintTitle}\u200b  `,
    });
    expect(spaced.groups[0].chosenTitle).toBe(sprintTitle);
    const empty = await ok('member', 'PUT', titlePath(task.number, ruleId), { title: '   ' });
    expect(empty.groups[0].chosenTitle).toBeNull();

    await ok('member', 'PUT', titlePath(task.number, ruleId), { title: sprintTitle });
    const own = await ok('member', 'PUT', titlePath(task.number, ruleId), { title: source });
    expect(own.groups[0].chosenTitle).toBeNull();
  });

  test('a title longer than a task’s is refused', async () => {
    const { ruleId, task } = await plannedTask(source);

    const refused = await call('member', 'PUT', titlePath(task.number, ruleId), {
      title: 'x'.repeat(501),
    });
    expect(refused.status).toBe(400);
  });

  test('the same title again changes nothing and writes nothing', async () => {
    const { ruleId, task } = await plannedTask(source);
    await ok('member', 'PUT', titlePath(task.number, ruleId), { title: sprintTitle });
    await ok('member', 'PUT', titlePath(task.number, ruleId), { title: sprintTitle });
    await ok('member', 'PUT', titlePath(task.number, ruleId), { title: null });
    await ok('member', 'PUT', titlePath(task.number, ruleId), { title: null });

    const written = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, task.id), eq(events.type, 'task.planned_title_set')));
    expect(written).toHaveLength(2);
  });

  test('a rule that does not act on the task is refused; a follower may not change it', async () => {
    const { ruleId, task } = await plannedTask(source);
    const otherType = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Sem regra',
      typeId: types.other,
    });

    const noRule = await call('member', 'PUT', titlePath(otherType.number, ruleId), {
      title: sprintTitle,
    });
    expect(noRule.status).toBe(422);
    expect(noRule.body.error.code).toBe('invalid_planned_title');
    await ok('member', 'POST', `/tasks/${task.number}/followers`, { userId: outsider.id });
    const follower = await call('outsider', 'PUT', titlePath(task.number, ruleId), {
      title: sprintTitle,
    });
    expect(follower.status).toBe(403);
  });

  test('the rule’s task takes the planned title', async () => {
    const { ruleId, task } = await plannedTask(source);
    await ok('member', 'PUT', titlePath(task.number, ruleId), { title: sprintTitle });

    const createdId = await deliverAndRunRule(ruleId, task);

    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    expect(created!.title).toBe(sprintTitle);
  });

  test('without a planned title the rule’s task takes the source task’s title', async () => {
    const { ruleId, task } = await plannedTask(source);

    const createdId = await deliverAndRunRule(ruleId, task);

    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    expect(created!.title).toBe(source);
  });

  test('once the rule created its task, the title it took is a record that no longer changes', async () => {
    const { ruleId, task } = await plannedTask(source);
    await ok('member', 'PUT', titlePath(task.number, ruleId), { title: sprintTitle });
    await deliverAndRunRule(ruleId, task);

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(planning.groups[0].chosenTitle).toBe(sprintTitle);
    expect(planning.groups[0].createdTask).not.toBeNull();
    const refused = await call('member', 'PUT', titlePath(task.number, ruleId), { title: null });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('planned_title_locked');
  });
});

describe('Planejamento’s people', () => {
  /** Someone on Sprint 161's people list, so they may be assigned there. */
  async function sprintPerson(name: string, extra: { isBot?: boolean } = {}) {
    const person = await createTestUser(db, admin, { role: 'member', name });
    if (extra.isBot) await db.update(users).set({ isBot: true }).where(eq(users.id, person.id));
    await db
      .insert(boardMembers)
      .values({ boardId: sprintId, userId: person.id, companyId: person.companyId });
    return person;
  }

  const personPath = (number: number, typeId: string) =>
    `/tasks/${number}/planned-assignees/${typeId}`;

  test('a person is picked, changed and cleared per step; each change goes to the Registro', async () => {
    const { task } = await plannedTask('Quem faz a revisão');
    const path = personPath(task.number, types.review);

    const picked = await ok('member', 'PUT', path, { userId: member.id });
    await ok('admin', 'PUT', path, { userId: admin.id });
    const cleared = await ok('member', 'PUT', path, { userId: null });

    expect(picked.groups[0].rows[1]).toMatchObject({
      typeId: types.review,
      estimateMinutes: null,
      plannedAssignee: { id: member.id, name: member.name },
    });
    expect(picked.lastChange.by.id).toBe(member.id);
    expect(cleared.groups[0].rows[1].plannedAssignee).toBeNull();
    const log = await ok('member', 'GET', `/tasks/${task.number}/log`);
    const changes = log.items
      .filter((entry: { type: string }) => entry.type === 'task.planned_assignee_set')
      .map((entry: { actor: { id: string }; data: object }) => [entry.actor.id, entry.data]);
    expect(changes).toEqual([
      [member.id, { taskTypeId: types.review, before: admin.id, after: null }],
      [admin.id, { taskTypeId: types.review, before: member.id, after: admin.id }],
      [member.id, { taskTypeId: types.review, before: null, after: member.id }],
    ]);
  });

  test('the people offered are those who may be assigned on the board it goes to', async () => {
    const { task } = await plannedTask('Quem pode ser escolhido');

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);

    const offeredIds = planning.groups[0].assignablePeople.map(
      (person: { id: string }) => person.id,
    );
    expect(offeredIds).toEqual(expect.arrayContaining([admin.id, member.id]));
    expect(offeredIds).not.toContain(outsider.id);
  });

  // Board rules are not limited by Atribuir tarefas: the saver's narrow reach must not cancel the
  // task the rule creates over a planned person (creating never fails over one).
  test('a planned person beyond the saver’s Atribuir reach is still assigned by the rule', async () => {
    const saver = await createTestUser(db, admin, { role: 'member', name: 'Quem salvou' });
    for (const boardId of [spec.boardId, sprintId]) {
      await db
        .insert(boardMembers)
        .values({ boardId, userId: saver.id, companyId: saver.companyId });
    }
    const profile = await ok('admin', 'POST', '/permission-profiles', { name: 'Só a si' });
    await ok('admin', 'PATCH', `/permission-profiles/${profile.id}`, {
      grants: [...permissionKeyList],
      reaches: { 'tasks.assign': 'own' },
    });
    await ok('admin', 'PUT', `/permission-profiles/${profile.id}/people`, { userIds: [saver.id] });
    const planned = await sprintPerson('Fora do alcance');
    const { ruleId, task } = await plannedTask('Pessoa fora do alcance');
    await db
      .update(boardAutomations)
      .set({ savedBy: saver.id })
      .where(eq(boardAutomations.id, ruleId));
    await ok('member', 'PUT', personPath(task.number, types.web), { userId: planned.id });
    await ok('member', 'POST', `/tasks/${task.number}/move`, { stageId: spec.deliveredId });
    const [moved] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, task.id), eq(events.type, 'task.moved')));

    const { result } = await executeCommand(
      db,
      { actor: userActor(saver), now: t.clock.now(), causationId: moved!.id, automationId: ruleId },
      applyBoardAutomation,
      { automationId: ruleId, taskId: task.id, triggerEventId: moved!.id },
    );

    expect(result?.createdTaskId).toBeTruthy();
    const [row] = await db.select().from(tasks).where(eq(tasks.id, result!.createdTaskId!));
    const assigned = await ok('admin', 'GET', `/tasks/${row!.number}`);
    expect(assigned.assignees.map((person: { id: string }) => person.id)).toEqual([planned.id]);
  });

  test('a person and hours share the step’s row: clearing one keeps the other', async () => {
    const { task } = await plannedTask('Horas e pessoa');
    const hoursPath = `/tasks/${task.number}/planned-estimates/${types.web}`;
    const path = personPath(task.number, types.web);

    await ok('member', 'PUT', hoursPath, { estimateMinutes: 120 });
    await ok('member', 'PUT', path, { userId: member.id });
    const withoutHours = await ok('member', 'PUT', hoursPath, { estimateMinutes: null });
    expect(withoutHours.groups[0].rows[0]).toMatchObject({
      estimateMinutes: null,
      plannedAssignee: { id: member.id },
    });

    await ok('member', 'PUT', path, { userId: null });
    const rows = await db
      .select()
      .from(taskPlannedEstimates)
      .where(eq(taskPlannedEstimates.taskId, task.id));
    expect(rows).toEqual([]);
  });

  test('someone who may not be assigned on that board, or a bot, is refused', async () => {
    const { task } = await plannedTask('Pessoa errada');
    const bot = await sprintPerson('Robô da sprint', { isBot: true });
    const path = personPath(task.number, types.web);

    const notOnBoard = await call('member', 'PUT', path, { userId: outsider.id });
    const aBot = await call('member', 'PUT', path, { userId: bot.id });
    const noRule = await call('member', 'PUT', personPath(task.number, types.other), {
      userId: member.id,
    });

    expect(notOnBoard.status).toBe(422);
    expect(notOnBoard.body.error.code).toBe('invalid_assignee');
    expect(aBot.body.error.code).toBe('invalid_assignee');
    expect(noRule.body.error.code).toBe('invalid_planned_type');
  });

  test('a follower may not pick anyone', async () => {
    const { task } = await plannedTask('Seguidor não escolhe pessoa');
    await ok('member', 'POST', `/tasks/${task.number}/followers`, { userId: outsider.id });

    const refused = await call('outsider', 'PUT', personPath(task.number, types.web), {
      userId: member.id,
    });

    expect(refused.status).toBe(403);
  });

  test('once the rule created its task, its people are a record too', async () => {
    const { ruleId, task } = await plannedTask('Pessoa já usada');
    const path = personPath(task.number, types.review);
    await ok('member', 'PUT', path, { userId: member.id });
    await deliverAndRunRule(ruleId, task);

    const changed = await call('member', 'PUT', path, { userId: admin.id });

    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe('planned_estimate_locked');
  });

  test('the rule assigns the person picked: its task at once, each next step when it is created', async () => {
    const { ruleId, task } = await plannedTask('Pessoas da sprint');
    await ok('member', 'PUT', personPath(task.number, types.web), { userId: member.id });
    await ok('member', 'PUT', personPath(task.number, types.review), { userId: admin.id });

    const createdId = await deliverAndRunRule(ruleId, task);

    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    const createdTask = await ok('member', 'GET', `/tasks/${created!.number}`);
    expect(createdTask.assignees.map((person: { id: string }) => person.id)).toEqual([member.id]);
    const [review, testStep] = createdTask.chain.followups;
    expect(review.plannedAssignee).toMatchObject({ id: admin.id, name: admin.name });
    expect(testStep.plannedAssignee).toBeUndefined();
    const reviewTask = await ok('member', 'POST', `/followups/${review.id}/create`);
    const reviewRead = await ok('member', 'GET', `/tasks/${reviewTask.number}`);
    expect(reviewRead.assignees.map((person: { id: string }) => person.id)).toEqual([admin.id]);
  });

  test('once the rule ran, each row names its task as it is created', async () => {
    const { ruleId, task } = await plannedTask('Linhas viram tarefas');
    const createdId = await deliverAndRunRule(ruleId, task);
    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    const createdTask = await ok('member', 'GET', `/tasks/${created!.number}`);
    const reviewTask = await ok(
      'member',
      'POST',
      `/followups/${createdTask.chain.followups[0].id}/create`,
    );

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);

    expect(planning.groups[0].rows.map((row: { task: unknown }) => row.task)).toEqual([
      {
        number: created!.number,
        title: 'Linhas viram tarefas',
        stageName: expect.any(String),
        isDone: false,
        assignees: [],
      },
      {
        number: reviewTask.number,
        title: reviewTask.title,
        stageName: expect.any(String),
        isDone: false,
        assignees: [],
      },
      null,
    ]);
  });

  test('someone who may no longer be assigned there is left out, and the new task’s Registro says so', async () => {
    const { ruleId, task } = await plannedTask('Pessoa saiu da sprint');
    const paula = await sprintPerson('Paula Saiu');
    await ok('member', 'PUT', personPath(task.number, types.web), { userId: paula.id });
    await ok('member', 'PUT', personPath(task.number, types.review), { userId: paula.id });
    await db.delete(boardMembers).where(eq(boardMembers.userId, paula.id));

    const createdId = await deliverAndRunRule(ruleId, task);

    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    const createdTask = await ok('member', 'GET', `/tasks/${created!.number}`);
    expect(createdTask.assignees).toEqual([]);
    expect(createdTask.chain.followups[0].plannedAssignee).toBeUndefined();
    const log = await ok('member', 'GET', `/tasks/${created!.number}/log`);
    const skipped = log.items
      .filter((entry: { type: string }) => entry.type === 'task.planned_assignee_skipped')
      .map((entry: { data: unknown }) => entry.data);
    expect(skipped).toHaveLength(2);
    expect(skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ taskTypeId: types.web, userId: paula.id }),
        expect.objectContaining({ taskTypeId: types.review, userId: paula.id }),
      ]),
    );
  });
});

describe('the Registro after a run', () => {
  test('the source says what the rule created and where; the new task names the rule and its board', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const source = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Registro nos dois lados',
      typeId: types.spec,
    });
    await ok('member', 'POST', `/tasks/${source.number}/move`, { stageId: spec.deliveredId });
    const [moved] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, source.id), eq(events.type, 'task.moved')));

    const { result } = await executeCommand(
      db,
      {
        actor: userActor(admin),
        now: t.clock.now(),
        causationId: moved!.id,
        automationId: saved.id,
      },
      applyBoardAutomation,
      { automationId: saved.id, taskId: source.id, triggerEventId: moved!.id },
    );

    const sourceLog = await ok('member', 'GET', `/tasks/${source.number}/log`);
    const ran = sourceLog.items.find(
      (entry: { type: string }) => entry.type === 'board_automation.ran',
    );
    expect(ran).toMatchObject({
      actor: { id: admin.id },
      data: {
        automationName: 'Especificação pronta → Sprint',
        outcome: 'created',
        skipReason: 'missing_estimate',
        targetBoardName: 'Sprint 161',
      },
    });
    const createdNumber = ran.data.createdTaskNumber as number;
    expect(result?.createdTaskId).toBeTruthy();
    const newLog = await ok('member', 'GET', `/tasks/${createdNumber}/log`);
    expect(
      newLog.items.find((entry: { type: string }) => entry.type === 'task.created'),
    ).toMatchObject({
      actor: { id: admin.id },
      data: {
        after: { createdFromTaskId: source.id },
        boardAutomation: { name: 'Especificação pronta → Sprint', boardName: 'Especificação' },
      },
    });
  });

  test('the new task takes the source task’s project', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const source = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Leva o projeto',
      typeId: types.spec,
    });

    const createdId = await deliverAndRun(saved.id, source);

    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    expect(created!.projectId).toBe(projectId);
  });

  test('a source task saved without a project still makes its task, without one', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const source = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Antiga, sem projeto',
      typeId: types.spec,
    });
    // As older data and the Runrun.it import leave some tasks.
    await db.update(tasks).set({ projectId: null }).where(eq(tasks.id, source.id));

    const createdId = await deliverAndRun(saved.id, source);

    const [created] = await db.select().from(tasks).where(eq(tasks.id, createdId));
    expect(created!.projectId).toBeNull();
  });
});

/** Delivers the task and runs the rule on it, as the worker would; the created task's id. */
async function deliverAndRun(ruleId: string, task: { id: string; number: number }) {
  await ok('member', 'POST', `/tasks/${task.number}/move`, { stageId: spec.deliveredId });
  const [moved] = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, task.id), eq(events.type, 'task.moved')));
  const { result } = await executeCommand(
    db,
    { actor: userActor(admin), now: t.clock.now(), causationId: moved!.id, automationId: ruleId },
    applyBoardAutomation,
    { automationId: ruleId, taskId: task.id, triggerEventId: moved!.id },
  );
  expect(result?.createdTaskId).toBeTruthy();
  return result!.createdTaskId!;
}
