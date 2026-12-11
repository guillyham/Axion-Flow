// Changing, on one task, the steps a "Criar em outro quadro" rule will create from it (owner,
// 2026-12-10: "a per task option, set a stage ongoing and remove/add stage"). The rule's task stays
// first; the steps after it are sent in order with `PUT /tasks/:number/planned-steps/:automationId`
// (removed, added, moved), and a step is made Contínua through its hours
// (`PUT /tasks/:number/planned-estimates/:typeId` with `isOngoing`). The rule and the target
// board's chain stay as they are. Once the rule has created its task, the steps are a record.
import { events, type Db } from '@rr/db';
import { localDate, type BoardAutomationBody } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { applyBoardAutomation } from '../commands/board-automation-apply.js';
import { executeCommand } from '../commands/bus.js';
import { updateTasksToSavedRules } from '../commands/chain-rule-update-pass.js';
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

const spec = { boardId: '', deliveredId: '' };
let sprintId = '';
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

/** A spec task the board rule acts on, and that rule. */
async function plannedTask(title: string, extra: Partial<BoardAutomationBody> = {}) {
  const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule(extra));
  const task = await ok('member', 'POST', '/tasks', {
    boardId: spec.boardId,
    projectId,
    title,
    typeId: types.spec,
  });
  return { ruleId: saved.id as string, task };
}

/** Delivers the task and runs the rule on it, as the worker would; the run's result. */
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
  return result!;
}

const setSteps = (who: Who, number: number, ruleId: string, typeIds: string[]) =>
  call(who, 'PUT', `/tasks/${number}/planned-steps/${ruleId}`, { typeIds });

const rowTypes = (planning: any) => planning.groups[0].rows.map((row: any) => row.typeId);

async function createdTask(createdTaskId: string) {
  const [made] = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, createdTaskId), eq(events.type, 'task.created')));
  const number = (made!.payload as any).after.number as number;
  return ok('member', 'GET', `/tasks/${number}`);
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

describe('the steps of one task', () => {
  test('a step removed is not listed, and the rule’s task is created without it', async () => {
    const { ruleId, task } = await plannedTask('Sem revisão');

    const planning = await ok('member', 'PUT', `/tasks/${task.number}/planned-steps/${ruleId}`, {
      typeIds: [types.test],
    });

    expect(rowTypes(planning)).toEqual([types.web, types.test]);
    const run = await deliverAndRun(ruleId, task);
    const made = await createdTask(run.createdTaskId!);
    expect(made.chain.followups.map((step: any) => step.typeId)).toEqual([types.test]);
  });

  test('a step of another type is added and moved; the rule’s task gets that chain', async () => {
    const { ruleId, task } = await plannedTask('Com correção');

    await ok('member', 'PUT', `/tasks/${task.number}/planned-steps/${ruleId}`, {
      typeIds: [types.review, types.other, types.test],
    });
    await ok('member', 'PUT', `/tasks/${task.number}/planned-estimates/${types.other}`, {
      estimateMinutes: 45,
    });

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(planning.groups[0].rows.map((row: any) => [row.typeName, row.role])).toEqual([
      ['Implementação Web', 'created'],
      ['Revisar o código', 'followup'],
      ['Correção', 'followup'],
      ['Testar funcionalidade', 'followup'],
    ]);
    const run = await deliverAndRun(ruleId, task);
    const made = await createdTask(run.createdTaskId!);
    expect(
      made.chain.followups.map((step: any) => [step.typeName, step.maxDurationMinutes]),
    ).toEqual([
      ['Revisar o código', null],
      ['Correção', 45],
      ['Testar funcionalidade', null],
    ]);
  });

  // Regression (review, 2026-12-11): the new task was taken for one that follows its board's rule, so
  // the board's next rule for the type took these steps away.
  test.each([
    ['steps', () => [types.other, types.review]],
    ['no steps', () => []],
  ])(
    '%s chosen on the task stay when its new board, without a rule, gets one later',
    async (_, chosen) => {
      const board = await ok('admin', 'POST', '/boards', {
        name: 'Sem regra',
        memberIds: [member.id],
      });
      const { ruleId, task } = await plannedTask('Quadro sem regra', {
        targetMode: 'fixed_board',
        targetNameStem: null,
        targetBoardId: board.id,
      });
      const steps = `/tasks/${task.number}/planned-steps/${ruleId}`;
      const setRules = (rules: object[]) =>
        ok('admin', 'PUT', `/boards/${board.id}/chain-rules`, { rules });
      const rules = [{ triggerTypeId: types.web, followups: [{ typeId: types.test }] }];
      // Planned against the board's rule, which is gone when the task is created.
      await setRules(rules);
      await ok('member', 'PUT', steps, { typeIds: chosen() });
      await setRules([]);
      const run = await deliverAndRun(ruleId, task);

      await setRules(rules);
      await updateTasksToSavedRules({ db, now: t.clock.now, pauseMs: 0 });

      const made = await createdTask(run.createdTaskId!);
      expect(made.chain.followups.map((step: any) => step.typeId)).toEqual(chosen());
    },
  );

  test('each change goes to the Registro; the same steps again write nothing', async () => {
    const { ruleId, task } = await plannedTask('Registro');

    await ok('member', 'PUT', `/tasks/${task.number}/planned-steps/${ruleId}`, {
      typeIds: [types.test],
    });
    await ok('member', 'PUT', `/tasks/${task.number}/planned-steps/${ruleId}`, {
      typeIds: [types.test],
    });

    const log = await ok('member', 'GET', `/tasks/${task.number}/log`);
    const changes = log.items
      .filter((entry: { type: string }) => entry.type === 'task.planned_steps_set')
      .map((entry: { data: object }) => entry.data);
    expect(changes).toEqual([
      { automationId: ruleId, before: [types.review, types.test], after: [types.test] },
    ]);
  });

  test('the board’s own steps again give the task back to the rule', async () => {
    const { ruleId, task } = await plannedTask('De volta');
    await ok('member', 'PUT', `/tasks/${task.number}/planned-steps/${ruleId}`, {
      typeIds: [types.test],
    });

    await ok('member', 'PUT', `/tasks/${task.number}/planned-steps/${ruleId}`, {
      typeIds: [types.review, types.test],
    });
    await ok('admin', 'PUT', `/boards/${sprintId}/chain-rules`, {
      rules: [{ triggerTypeId: types.web, followups: [{ typeId: types.review }] }],
    });

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(rowTypes(planning)).toEqual([types.web, types.review]);
    await ok('admin', 'PUT', `/boards/${sprintId}/chain-rules`, {
      rules: [
        {
          triggerTypeId: types.web,
          followups: [{ typeId: types.review }, { typeId: types.test }],
        },
      ],
    });
  });

  test('the rule’s own type, a type twice or an unknown type are refused', async () => {
    const { ruleId, task } = await plannedTask('Tipos errados');

    const own = await setSteps('member', task.number, ruleId, [types.web]);
    const twice = await setSteps('member', task.number, ruleId, [types.test, types.test]);
    const unknown = await setSteps('member', task.number, ruleId, ['01ARZ3NDEKTSV4RRFFQ69G5FAV']);

    expect(own.status).toBe(422);
    expect(own.body.error.code).toBe('invalid_followup');
    expect(twice.status).toBe(400);
    expect(unknown.status).toBe(422);
  });

  test('a rule that does not act on the task is refused; a follower may not change it', async () => {
    const { ruleId, task } = await plannedTask('Só quem edita');
    const other = await ok('member', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Outro tipo',
      typeId: types.other,
    });
    await ok('member', 'POST', `/tasks/${task.number}/followers`, { userId: outsider.id });

    const notActing = await setSteps('member', other.number, ruleId, [types.test]);
    const follower = await setSteps('outsider', task.number, ruleId, [types.test]);

    expect(notActing.status).toBe(422);
    expect(notActing.body.error.code).toBe('invalid_planned_type');
    expect(follower.status).toBe(403);
  });

  test('once the rule created its task, the steps are a record', async () => {
    const { ruleId, task } = await plannedTask('Já criada');
    await deliverAndRun(ruleId, task);

    const refused = await setSteps('member', task.number, ruleId, [types.test]);

    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('planned_estimate_locked');
  });
});

describe('a Contínua step', () => {
  test('has no hours and is not missing any; its task is created as Contínua', async () => {
    const { ruleId, task } = await plannedTask('Teste contínuo', {
      missingEstimatePolicy: 'skip_and_warn',
    });
    const hours = (typeId: string, body: object) =>
      ok('member', 'PUT', `/tasks/${task.number}/planned-estimates/${typeId}`, body);
    await hours(types.web, { estimateMinutes: 240 });
    await hours(types.review, { estimateMinutes: 60 });

    const planning = await hours(types.test, { estimateMinutes: null, isOngoing: true });

    expect(planning.groups[0].rows[2]).toMatchObject({ estimateMinutes: null, isOngoing: true });
    const run = await deliverAndRun(ruleId, task);
    expect(run.createdTaskId).toBeTruthy();
    const made = await createdTask(run.createdTaskId!);
    expect(made.chain.followups[1]).toMatchObject({ isOngoing: true, maxDurationMinutes: null });
  });

  test('the task the rule creates can be Contínua too', async () => {
    const { ruleId, task } = await plannedTask('Implementação contínua');
    await ok('member', 'PUT', `/tasks/${task.number}/planned-estimates/${types.web}`, {
      estimateMinutes: null,
      isOngoing: true,
    });

    const run = await deliverAndRun(ruleId, task);

    const made = await createdTask(run.createdTaskId!);
    expect(made).toMatchObject({ isOngoing: true, estimateMinutes: null });
  });

  test('hours end Contínua; the Registro says both', async () => {
    const { task } = await plannedTask('Contínua e depois horas');
    const path = `/tasks/${task.number}/planned-estimates/${types.review}`;

    await ok('member', 'PUT', path, { estimateMinutes: null, isOngoing: true });
    const planning = await ok('member', 'PUT', path, { estimateMinutes: 60 });

    expect(planning.groups[0].rows[1]).toMatchObject({ estimateMinutes: 60, isOngoing: false });
    const log = await ok('member', 'GET', `/tasks/${task.number}/log`);
    const changes = log.items
      .filter((entry: { type: string }) => entry.type === 'task.planned_estimate_set')
      .map((entry: { data: object }) => entry.data);
    expect(changes).toEqual([
      { taskTypeId: types.review, before: null, after: 60, wasOngoing: true, isOngoing: false },
      { taskTypeId: types.review, before: null, after: null, wasOngoing: false, isOngoing: true },
    ]);
  });

  test('hours and Contínua together are refused', async () => {
    const { task } = await plannedTask('Os dois');

    const refused = await call(
      'member',
      'PUT',
      `/tasks/${task.number}/planned-estimates/${types.review}`,
      { estimateMinutes: 60, isOngoing: true },
    );

    expect(refused.status).toBe(400);
  });
});
