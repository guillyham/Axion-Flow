// What a board rule created, changed or deleted does, by itself, for the tasks that exist already
// (owner, 2026-12-11: "old ones never get updated"). Only Tarefas seguintes are written onto a task
// when it is created, and only when its creator asked for them, so a saved rule leaves every
// existing chain as it was. Regras de colunas and Criar em outro quadro are read when the task
// moves, so a change reaches every task by itself.
import type { BoardAutomationBody } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let admin: TestUser;
let member: TestUser;
const cookies = {} as Record<'admin' | 'member', string>;
type Who = keyof typeof cookies;

const spec = { boardId: '', backlogId: '', deliveredId: '' };
const sprint = { boardId: '' };
let projectId = '';
const types = { spec: '', web: '', review: '', test: '' };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function ok(who: Who, method: Parameters<typeof call>[1], path: string, payload?: object) {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

/** The sprint's Tarefas seguintes for Implementação Web: these types, in order. */
const setWebRule = (typeIds: string[], maxDurationMinutes: number | null = null) =>
  ok('admin', 'PUT', `/boards/${sprint.boardId}/chain-rules`, {
    rules:
      typeIds.length === 0
        ? []
        : [
            {
              triggerTypeId: types.web,
              followups: typeIds.map((typeId) => ({ typeId, maxDurationMinutes })),
            },
          ],
  });

const webTask = (title: string, applyChainRule: boolean) =>
  ok('member', 'POST', '/tasks', {
    boardId: sprint.boardId,
    projectId,
    title,
    typeId: types.web,
    applyChainRule,
  });

const specTask = (title: string) =>
  ok('member', 'POST', '/tasks', { boardId: spec.boardId, projectId, title, typeId: types.spec });

async function chainTypes(number: number) {
  const task = await ok('member', 'GET', `/tasks/${number}`);
  return task.chain.followups.map((step: any) => step.typeId);
}

async function plannedTypes(number: number) {
  const planning = await ok('member', 'GET', `/tasks/${number}/planning`);
  return planning.groups.map((group: any) => group.rows.map((row: any) => row.typeId));
}

const boardRule = (extra: Partial<BoardAutomationBody> = {}): BoardAutomationBody => ({
  name: 'Especificação pronta → Sprint',
  isEnabled: true,
  triggerStageId: spec.deliveredId,
  taskTypeId: types.spec,
  targetMode: 'fixed_board',
  targetNameStem: null,
  targetBoardId: sprint.boardId,
  createdTypeId: types.web,
  missingEstimatePolicy: 'create_and_warn',
  ...extra,
});

beforeAll(async () => {
  t = await buildTestApp();
  ({ app } = t);
  ({ admin, member } = await seedCompany(t.db));
  cookies.admin = await loginAs(app, admin);
  cookies.member = await loginAs(app, member);
  for (const [key, name] of [
    ['spec', 'Especificação'],
    ['web', 'Implementação Web'],
    ['review', 'Revisar o código'],
    ['test', 'Testar funcionalidade'],
  ] as const)
    types[key] = (await ok('admin', 'POST', '/task-types', { name })).id;
  const client = await ok('admin', 'POST', '/clients', { name: 'Cliente Exemplo' });
  projectId = (await ok('admin', 'POST', '/projects', { clientId: client.id, name: 'Portal' })).id;
  const memberIds = [member.id];
  spec.boardId = (await ok('admin', 'POST', '/boards', { name: 'Especificação', memberIds })).id;
  spec.backlogId = (await ok('admin', 'GET', `/boards/${spec.boardId}`)).stages[0].id;
  spec.deliveredId = (
    await ok('admin', 'POST', `/boards/${spec.boardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).id;
  sprint.boardId = (await ok('admin', 'POST', '/boards', { name: 'Sprint 161', memberIds })).id;
});

afterAll(async () => {
  await t?.close();
});

describe('Tarefas seguintes', () => {
  afterEach(() => setWebRule([]));

  test('a rule created later gives a chain to no existing task', async () => {
    const task = await webTask('Antes da regra', false);

    await setWebRule([types.review]);

    expect(await chainTypes(task.number)).toEqual([]);
  });

  test('a task created with the rule keeps its steps and limits when the rule changes', async () => {
    await setWebRule([types.review], 60);
    const task = await webTask('Com a regra antiga', true);

    await setWebRule([types.review, types.test], 30);

    const { chain } = await ok('member', 'GET', `/tasks/${task.number}`);
    expect(chain.followups.map((step: any) => [step.typeId, step.maxDurationMinutes])).toEqual([
      [types.review, 60],
    ]);
  });

  test('a task created with the rule keeps its steps when the rule is deleted', async () => {
    await setWebRule([types.review]);
    const task = await webTask('Regra apagada depois', true);

    await setWebRule([]);

    expect(await chainTypes(task.number)).toEqual([types.review]);
  });
});

describe('Regras de colunas', () => {
  test('a rule created, then deleted, holds for a task that existed before it', async () => {
    const task = await specTask('Sem anexo');
    const move = () =>
      call('member', 'POST', `/tasks/${task.number}/move`, { stageId: spec.deliveredId });

    await ok('admin', 'POST', `/boards/${spec.boardId}/column-rules`, {
      stageId: spec.deliveredId,
      requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
      taskTypeIds: null,
    });
    const refused = await move();
    const { items } = await ok('admin', 'GET', `/boards/${spec.boardId}/column-rules`);
    await ok('admin', 'DELETE', `/column-rules/${items[0].id}`);
    const allowed = await move();

    expect([refused.status, refused.body.error.code]).toEqual([422, 'column_requirements_unmet']);
    expect(allowed.status).toBe(200);
  });
});

describe('Criar em outro quadro', () => {
  let ruleId = '';
  afterEach(async () => {
    if (ruleId !== '') await ok('admin', 'DELETE', `/board-automations/${ruleId}`);
    ruleId = '';
    await setWebRule([]);
  });
  const addRule = async () => {
    ruleId = (await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, boardRule())).id;
  };

  test('a rule created, changed and deleted shows at once on an existing task', async () => {
    const task = await specTask('Planejada antes');

    await addRule();
    const created = await plannedTypes(task.number);
    await ok(
      'admin',
      'PUT',
      `/board-automations/${ruleId}`,
      boardRule({ createdTypeId: types.test }),
    );
    const changed = await plannedTypes(task.number);
    await ok('admin', 'DELETE', `/board-automations/${ruleId}`);
    ruleId = '';
    const deleted = await plannedTypes(task.number);

    expect([created, changed, deleted]).toEqual([[[types.web]], [[types.test]], []]);
  });

  test('the target board’s new steps reach a planned task, and its planned hours stay', async () => {
    await setWebRule([types.review]);
    await addRule();
    const task = await specTask('Horas combinadas');
    await ok('member', 'PUT', `/tasks/${task.number}/planned-estimates/${types.review}`, {
      estimateMinutes: 90,
    });

    await setWebRule([types.review, types.test]);

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(planning.groups[0].rows.map((row: any) => [row.typeId, row.estimateMinutes])).toEqual([
      [types.web, null],
      [types.review, 90],
      [types.test, null],
    ]);
  });

  test('steps changed on the task itself do not follow the target board’s chain', async () => {
    await setWebRule([types.review]);
    await addRule();
    const task = await specTask('Etapas ajustadas');
    await ok('member', 'PUT', `/tasks/${task.number}/planned-steps/${ruleId}`, { typeIds: [] });

    await setWebRule([types.review, types.test]);

    expect(await plannedTypes(task.number)).toEqual([[types.web]]);
  });

  test('a task moved into the column before the rule existed waits for a Criar', async () => {
    const task = await specTask('Entregue antes da regra');
    await ok('member', 'POST', `/tasks/${task.number}/move`, { stageId: spec.deliveredId });

    await addRule();

    const planning = await ok('member', 'GET', `/tasks/${task.number}/planning`);
    expect(planning.groups[0].isAwaitingCreation).toBe(true);
  });
});
