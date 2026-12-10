// A "Criar em outro quadro" rule asks the person who moved the task first (owner, 2026-12-10: "the
// prompt has to show up to the user that moves the task to the stage that procs the events";
// "ask before creating"). The move's answer lists what each rule would create (`ruleOffers`), and
// the worker, for a person's own move, creates nothing: Criar does it, through
// `POST /tasks/:number/rule-tasks/:automationId`, as the rule's saver. Agora não leaves it waiting,
// and the source's Tarefas encadeadas keep a Criar (`isAwaitingCreation`). A rule that would create
// nothing is not offered; the worker still logs why and tells who delivered, as before.
import { boardAutomationRuns, events, tasks, type Db } from '@rr/db';
import { localDate, type BoardAutomationBody } from '@rr/shared';
import { and, desc, eq } from 'drizzle-orm';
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
let guest: TestUser;
let outsider: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'guest' | 'outsider', string>;
type Who = keyof typeof cookies;
type Reply = { status: number; body: any };

const spec = { boardId: '', backlogId: '', deliveredId: '' };
const sprint = { boardId: '' };
let projectId = '';
const types = { spec: '', web: '', review: '', test: '' };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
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
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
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

async function specTask(title: string) {
  return ok('member', 'POST', '/tasks', {
    boardId: spec.boardId,
    projectId,
    title,
    typeId: types.spec,
  });
}

/** The worker's run for the task's latest move, as it runs for a person's own move. */
async function workerRun(ruleId: string, taskId: string) {
  const [moved] = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, taskId), eq(events.type, 'task.moved')))
    .orderBy(desc(events.seq))
    .limit(1);
  const { result } = await executeCommand(
    db,
    { actor: userActor(admin), now: t.clock.now(), causationId: moved!.id, automationId: ruleId },
    applyBoardAutomation,
    { automationId: ruleId, taskId, triggerEventId: moved!.id, waitsForPerson: true },
  );
  return result;
}

const onSprint = () => db.select().from(tasks).where(eq(tasks.boardId, sprint.boardId));
const createRuleTasks = (who: Who, number: number, ruleId: string) =>
  call(who, 'POST', `/tasks/${number}/rule-tasks/${ruleId}`);

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  for (const [who, user] of Object.entries({ admin, member, guest, outsider }))
    cookies[who as Who] = await loginAs(app, user);

  for (const [key, name] of [
    ['spec', 'Especificação'],
    ['web', 'Implementação Web'],
    ['review', 'Revisar o código'],
    ['test', 'Testar funcionalidade'],
  ] as const)
    types[key] = (await ok('admin', 'POST', '/task-types', { name })).id;
  const client = await ok('admin', 'POST', '/clients', { name: 'Cliente Exemplo' });
  projectId = (await ok('admin', 'POST', '/projects', { clientId: client.id, name: 'Portal' })).id;

  spec.boardId = (
    await ok('admin', 'POST', '/boards', {
      name: 'Especificação',
      memberIds: [member.id, guest.id],
    })
  ).id;
  spec.backlogId = (await ok('admin', 'GET', `/boards/${spec.boardId}`)).stages[0].id;
  spec.deliveredId = (
    await ok('admin', 'POST', `/boards/${spec.boardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).id;
  sprint.boardId = (
    await ok('admin', 'POST', '/boards', {
      name: 'Sprint 161',
      isSprint: true,
      sprintStartsOn: dayFromToday(-2),
      sprintEndsOn: dayFromToday(9),
      memberIds: [member.id],
    })
  ).id;
  await ok('admin', 'PUT', `/boards/${sprint.boardId}/chain-rules`, {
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

describe('moving a task into the rule’s column', () => {
  test('the move lists what the rule would create, and the worker creates nothing', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const source = await specTask('Tela de login');

    const moved = await ok('member', 'POST', `/tasks/${source.number}/move`, {
      stageId: spec.deliveredId,
    });

    expect(moved.ruleOffers).toEqual([
      {
        taskNumber: source.number,
        automationId: saved.id,
        automationName: 'Especificação pronta → Sprint',
        targetBoardName: 'Sprint 161',
        createdTypeName: 'Implementação Web',
        followupTypeNames: ['Revisar o código', 'Testar funcionalidade'],
      },
    ]);
    expect(await workerRun(saved.id, source.id)).toBeNull();
    expect(await onSprint()).toEqual([]);
    const planning = await ok('member', 'GET', `/tasks/${source.number}/planning`);
    expect(planning.groups[0]).toMatchObject({ createdTask: null, isAwaitingCreation: true });
  });

  test('Criar creates the task and its chain as the rule’s saver, and says who said Criar', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const source = await specTask('Tela de cadastro');
    await ok('member', 'POST', `/tasks/${source.number}/move`, { stageId: spec.deliveredId });
    await workerRun(saved.id, source.id);

    const created = await createRuleTasks('member', source.number, saved.id);

    expect(created.status).toBe(200);
    // No hours were planned: created anyway, as "criar mesmo assim" says.
    expect(created.body).toMatchObject({ outcome: 'created', skipReason: 'missing_estimate' });
    const made = await ok('member', 'GET', `/tasks/${created.body.createdTaskNumber}`);
    expect(made).toMatchObject({ boardId: sprint.boardId, createdFrom: { number: source.number } });
    expect(made.chain.followups.map((step: any) => step.typeName)).toEqual([
      'Revisar o código',
      'Testar funcionalidade',
    ]);
    const [ran] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, saved.id), eq(events.type, 'board_automation.ran')));
    expect(ran!.actorId).toBe(admin.id);
    expect(ran!.payload).toMatchObject({ outcome: 'created', confirmedBy: member.id });
    const planning = await ok('member', 'GET', `/tasks/${source.number}/planning`);
    expect(planning.groups[0].isAwaitingCreation).toBe(false);
  });

  test('Criar once only: a second one, or one after the task left the column, is refused', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const first = await specTask('Uma vez só');
    await ok('member', 'POST', `/tasks/${first.number}/move`, { stageId: spec.deliveredId });
    expect((await createRuleTasks('member', first.number, saved.id)).status).toBe(200);
    expect((await createRuleTasks('member', first.number, saved.id)).status).toBe(409);

    const second = await specTask('Saiu da coluna');
    await ok('member', 'POST', `/tasks/${second.number}/move`, { stageId: spec.deliveredId });
    await ok('admin', 'POST', `/tasks/${second.number}/move`, { stageId: spec.backlogId });
    expect((await createRuleTasks('member', second.number, saved.id)).status).toBe(409);
  });

  test('a guest may not say Criar; someone who does not see the task gets 404', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const source = await specTask('Só quem edita');
    await ok('member', 'POST', `/tasks/${source.number}/move`, { stageId: spec.deliveredId });

    expect((await createRuleTasks('guest', source.number, saved.id)).status).toBe(403);
    expect((await createRuleTasks('outsider', source.number, saved.id)).status).toBe(404);
    expect(await onSprint()).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ createdFromTaskId: source.id })]),
    );
  });

  test('a rule that would create nothing is not offered; the worker logs why, as before', async () => {
    const saved = await ok(
      'admin',
      'POST',
      `/boards/${spec.boardId}/automations`,
      rule({ missingEstimatePolicy: 'skip_and_warn' }),
    );
    const source = await specTask('Sem horas, não criar');

    const moved = await ok('member', 'POST', `/tasks/${source.number}/move`, {
      stageId: spec.deliveredId,
    });

    expect(moved.ruleOffers).toEqual([]);
    expect(await workerRun(saved.id, source.id)).toEqual({
      createdTaskId: null,
      reason: 'missing_estimate',
    });
    const runs = await db
      .select()
      .from(boardAutomationRuns)
      .where(eq(boardAutomationRuns.taskId, source.id));
    expect(runs.map((run) => run.skipReason)).toEqual(['missing_estimate']);
  });

  test('a bulk delivery lists each task’s offers', async () => {
    const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
    const one = await specTask('Lote um');
    const two = await specTask('Lote dois');

    const answer = await ok('member', 'POST', '/tasks/bulk', {
      numbers: [one.number, two.number],
      action: { kind: 'deliver' },
    });

    expect(answer.ruleOffers.map((offer: any) => [offer.taskNumber, offer.automationId])).toEqual([
      [one.number, saved.id],
      [two.number, saved.id],
    ]);
  });
});
