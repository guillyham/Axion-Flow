// Board rules "Criar em outro quadro" run by the worker (docs/design/automations/
// cross-board-chain.md): planning hours on a spec task, the spec delivered, the task created on the
// current sprint with those hours (or on the board the task chose instead), its follow-ups carrying
// their planned hours; the missing-estimate
// policies, no current sprint, a saver who lost the target board, one run per event, and the loop
// limits (never for its own effects, at most 3 rules in a chain; personal rules keep ignoring
// rule-made events).
//
// The data is made through the API (`app.inject`), as people make it; the handlers then get the
// events those requests wrote, in `seq` order, as the dispatcher would, including the events the
// rules wrote themselves.
import {
  boardAutomationRuns,
  events,
  notifications,
  taskAssignees,
  taskFollowups,
  tasks,
  taskTags,
  type Db,
} from '@rr/db';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '@rr/api/src/test/helpers.js';
import { localDate, type BoardAutomationBody, type StoredEvent } from '@rr/shared';
import { and, asc, eq, gt } from 'drizzle-orm';
import { createRuleTasks, ruleOffersFor } from '@rr/api/src/commands/board-automation-offers.js';
import { userActor } from '@rr/api/src/commands/users.js';
import { createBoardAutomationHandler } from './board-automations.js';
import type { EventHandler } from './outbox.js';
import { createPersonalAutomationHandler } from './personal-automations.js';

/**
 * The handlers' time: the test app's clock, which stands still while this file runs. The API's
 * commands read the same clock, so both agree on which sprint is current; a fixed date here made
 * the API pick another sprint once the real calendar passed it (regression, 2026-12-13).
 */
function handledAt(): Date {
  return t.clock.now();
}

/** The calendar day `days` from the test clock's today, in the company's zone. */
function dayFromToday(days: number): string {
  return localDate(new Date(t.clock.now().getTime() + days * 86_400_000), 'America/Sao_Paulo');
}

let t: TestApp;
let app: TestApp['app'];
let db: Db;
let handlers: EventHandler[];

let admin: TestUser;
let planner: TestUser;
let follower: TestUser;
const cookies = {} as Record<'admin' | 'planner' | 'follower', string>;
type Who = keyof typeof cookies;

/** Especificação: Backlog, Em planejamento, Entregue. */
const spec = { boardId: '', backlogId: '', planningId: '', deliveredId: '' };
/** Sprint 161 (current), with Entregue so its tasks can be delivered. */
const sprint161 = { boardId: '', deliveredId: '' };
/** Sprint 162, next, whose dates have not started. */
let sprint162Id = '';
const types = { spec: '', web: '', review: '', test: '' };
let lastSeq = 0;
let projectId: string;

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  return app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
}
async function ok(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  const response = await call(who, method, path, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.body === '' ? undefined : response.json();
}

async function board(name: string, extra: object = {}): Promise<{ id: string; backlogId: string }> {
  const created = await ok('admin', 'POST', '/boards', {
    name,
    memberIds: [planner.id, follower.id],
    ...extra,
  });
  const detail = await ok('admin', 'GET', `/boards/${created.id}`);
  return { id: created.id, backlogId: detail.stages[0].id };
}
async function stage(boardId: string, name: string, timeBehaviour: string): Promise<string> {
  return (await ok('admin', 'POST', `/boards/${boardId}/stages`, { name, timeBehaviour })).id;
}
async function type(name: string): Promise<string> {
  return (await ok('admin', 'POST', '/task-types', { name })).id;
}

/** "Especificação pronta → Sprint": Especificação entering Entregue creates Implementação Web. */
function specRule(extra: Partial<BoardAutomationBody> = {}): BoardAutomationBody {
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
const saveRule = async (boardId: string, body: BoardAutomationBody, who: Who = 'admin') =>
  (await ok(who, 'POST', `/boards/${boardId}/automations`, body)).id as string;

async function specTask(title = 'Cadastro de lembretes por agendamento') {
  return ok('planner', 'POST', '/tasks', {
    boardId: spec.boardId,
    projectId,
    stageId: spec.planningId,
    title,
    typeId: types.spec,
  });
}
const plan = (number: number, typeId: string, minutes: number | null) =>
  ok('planner', 'PUT', `/tasks/${number}/planned-estimates/${typeId}`, {
    estimateMinutes: minutes,
  });
/** Moves the task as a person would, without answering what the rules ask. */
const moveOnly = (who: Who, number: number, stageId: string) =>
  ok(who, 'POST', `/tasks/${number}/move`, { stageId });

/**
 * Moves the task as `who`, who then says Criar to every board rule that asks them (owner,
 * 2026-12-10: a person's own move asks first), at the handlers' time. A rule that would create
 * nothing asks nothing: the worker logs why.
 */
async function move(who: Who, number: number, stageId: string) {
  const moved = await moveOnly(who, number, stageId);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, moved.id));
  for (const offer of await ruleOffersFor(db, task!, handledAt())) {
    const actor = userActor(people()[who]);
    await createRuleTasks(
      db,
      { actor, now: handledAt() },
      {
        number,
        automationId: offer.automationId,
      },
    );
  }
  return moved;
}
const people = () => ({ admin, planner, follower });

/** The events written since the last call, in `seq` order. */
async function newEvents(): Promise<StoredEvent[]> {
  const rows = (await db
    .select()
    .from(events)
    .where(gt(events.seq, lastSeq))
    .orderBy(asc(events.seq))) as StoredEvent[];
  lastSeq = rows.at(-1)?.seq ?? lastSeq;
  return rows;
}

/** Gives the handlers every new event, then the events they wrote, until nothing new is written. */
async function dispatch(): Promise<void> {
  for (let round = 0; round < 10; round++) {
    const pending = await newEvents();
    if (pending.length === 0) return;
    for (const event of pending) for (const handler of handlers) await handler.handle(event);
  }
  throw new Error('rules kept writing events');
}

async function createdFrom(sourceId: string) {
  return db.select().from(tasks).where(eq(tasks.createdFromTaskId, sourceId));
}
async function runsOf(automationId: string) {
  return db
    .select()
    .from(boardAutomationRuns)
    .where(eq(boardAutomationRuns.automationId, automationId))
    .orderBy(asc(boardAutomationRuns.ranAt));
}
async function noticesFor(userId: string, kind: string) {
  return db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.kind, kind as never)));
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member: planner } = await seedCompany(db, { timezone: 'America/Sao_Paulo' }));
  follower = await createTestUser(db, admin, { role: 'member', name: 'Fábio Seguidor' });
  for (const [who, user] of Object.entries({ admin, planner, follower }))
    cookies[who as Who] = await loginAs(app, user);

  types.spec = await type('Especificação');
  types.web = await type('Implementação Web');
  types.review = await type('Revisar o código');
  types.test = await type('Testar funcionalidade');

  const specBoard = await board('Especificação');
  spec.boardId = specBoard.id;
  spec.backlogId = specBoard.backlogId;
  spec.planningId = await stage(spec.boardId, 'Em planejamento', 'counting');
  spec.deliveredId = await stage(spec.boardId, 'Entregue', 'done');

  await board('Sprint 160', {
    isSprint: true,
    sprintStartsOn: dayFromToday(-26),
    sprintEndsOn: dayFromToday(-15),
  });
  const current = await board('Sprint 161', {
    isSprint: true,
    sprintStartsOn: dayFromToday(-2),
    sprintEndsOn: dayFromToday(9),
  });
  // Higher-numbered, but its dates have not started: the dates win.
  const next = await board('Sprint 162', {
    isSprint: true,
    sprintStartsOn: dayFromToday(12),
    sprintEndsOn: dayFromToday(23),
  });
  sprint161.boardId = current.id;
  sprint162Id = next.id;
  sprint161.deliveredId = await stage(current.id, 'Entregue', 'done');
  await ok('admin', 'PUT', `/boards/${current.id}/chain-rules`, {
    rules: [
      {
        triggerTypeId: types.web,
        followups: [
          { typeId: types.review, maxDurationMinutes: 30 },
          { typeId: types.test, maxDurationMinutes: 30 },
        ],
      },
    ],
  });

  handlers = [
    createPersonalAutomationHandler({ db, now: handledAt }),
    createBoardAutomationHandler({ db, now: handledAt }),
  ];
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  for (const boardId of [spec.boardId, sprint161.boardId]) {
    const listed = await ok('admin', 'GET', `/boards/${boardId}/automations`);
    for (const rule of listed.items) await ok('admin', 'DELETE', `/board-automations/${rule.id}`);
  }
  await newEvents();
});

describe('planning hours on the spec, then delivery', () => {
  test('creates the task on the current sprint with the planned hours, its follow-ups carrying theirs', async () => {
    const ruleId = await saveRule(spec.boardId, specRule());
    const source = await specTask();
    await ok('admin', 'POST', `/tasks/${source.number}/followers`, { userId: follower.id });
    await plan(source.number, types.web, 120);
    await plan(source.number, types.review, 60);
    await plan(source.number, types.test, 45);

    await move('planner', source.number, spec.deliveredId);
    await dispatch();

    const [created] = await createdFrom(source.id);
    expect(created).toMatchObject({
      boardId: sprint161.boardId,
      title: source.title,
      typeId: types.web,
      estimateMinutes: 120,
      createdFromTaskNumber: source.number,
    });
    expect(
      await db.select().from(taskAssignees).where(eq(taskAssignees.taskId, created!.id)),
    ).toEqual([]);
    const chain = await db
      .select()
      .from(taskFollowups)
      .where(eq(taskFollowups.taskId, created!.id))
      .orderBy(asc(taskFollowups.position));
    expect(chain.map((item) => [item.typeId, item.maxDurationMinutes])).toEqual([
      [types.review, 60],
      [types.test, 45],
    ]);
    const [createdEvent] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, created!.id), eq(events.type, 'task.created')));
    expect(createdEvent).toMatchObject({ automationId: ruleId, actorId: admin.id });
    expect(await runsOf(ruleId)).toMatchObject([
      { outcome: 'created', skipReason: null, createdTaskId: created!.id, missingEstimateCount: 0 },
    ]);
    expect(await noticesFor(planner.id, 'board_automation_created')).toMatchObject([
      { taskId: created!.id, data: { automationId: ruleId } },
    ]);
    expect(await noticesFor(follower.id, 'board_automation_missing_estimate')).toEqual([]);
    // The bell names the rule, as it names a person's own rule.
    const bell = await ok('planner', 'GET', '/notifications');
    expect(bell.items).toContainEqual(
      expect.objectContaining({
        kind: 'board_automation_created',
        task: { number: created!.number, title: source.title },
        automation: { id: ruleId, name: 'Especificação pronta → Sprint' },
      }),
    );
  });

  test('the follow-up created on delivery of the sprint task has its planned hours', async () => {
    await saveRule(spec.boardId, specRule());
    const source = await specTask('Exportar relatório');
    await plan(source.number, types.web, 120);
    await plan(source.number, types.review, 90);
    await plan(source.number, types.test, 30);
    await move('planner', source.number, spec.deliveredId);
    await dispatch();
    const [created] = await createdFrom(source.id);

    const moved = await move('admin', created!.number, sprint161.deliveredId);
    const followup = await ok('admin', 'POST', `/followups/${moved.nextFollowup.id}/create`);

    const [review] = await db.select().from(tasks).where(eq(tasks.id, followup.id));
    expect(review).toMatchObject({
      typeId: types.review,
      estimateMinutes: 90,
      boardId: sprint161.boardId,
    });
    // Both say whose Planejamento their hours came from ("2h do Planejamento de #64000").
    for (const number of [created!.number, followup.number]) {
      const planning = await ok('admin', 'GET', `/tasks/${number}/planning`);
      expect(planning.plannedFrom).toEqual({ taskNumber: source.number });
    }
    const sourcePlanning = await ok('admin', 'GET', `/tasks/${source.number}/planning`);
    expect(sourcePlanning.plannedFrom).toBeNull();
  });

  test('a board chosen on the task’s Planejamento takes the task there instead of the current sprint', async () => {
    const ruleId = await saveRule(spec.boardId, specRule());
    const source = await specTask('Vai para a próxima sprint');
    await plan(source.number, types.web, 120);
    await ok('planner', 'PUT', `/tasks/${source.number}/planned-targets/${ruleId}`, {
      boardId: sprint162Id,
    });

    await move('planner', source.number, spec.deliveredId);
    await dispatch();

    const [created] = await createdFrom(source.id);
    expect(created).toMatchObject({ boardId: sprint162Id, estimateMinutes: 120 });
    expect(await runsOf(ruleId)).toMatchObject([
      { outcome: 'created', skipReason: null, targetBoardId: sprint162Id },
    ]);
  });

  test('a title planned in the task’s Tarefas encadeadas names the task the rule creates', async () => {
    const ruleId = await saveRule(spec.boardId, specRule());
    const source = await specTask(
      '[ESPECIFICAR] Tratar RG no campo "InscricaoEstadualTomador" NFSe',
    );
    await plan(source.number, types.web, 60);
    await ok('planner', 'PUT', `/tasks/${source.number}/planned-titles/${ruleId}`, {
      title: 'Tratar RG no campo "InscricaoEstadualTomador" NFSe',
    });

    await move('planner', source.number, spec.deliveredId);
    await dispatch();

    const [created] = await createdFrom(source.id);
    expect(created?.title).toBe('Tratar RG no campo "InscricaoEstadualTomador" NFSe');
  });

  test('the same event handled twice runs the rule once', async () => {
    const ruleId = await saveRule(spec.boardId, specRule());
    const source = await specTask('Duas vezes');
    await plan(source.number, types.web, 60);
    await plan(source.number, types.review, 60);
    await plan(source.number, types.test, 60);
    await move('planner', source.number, spec.deliveredId);
    const pending = await newEvents();
    for (const event of [...pending, ...pending])
      for (const handler of handlers) await handler.handle(event);
    await dispatch();

    expect(await createdFrom(source.id)).toHaveLength(1);
    expect(await runsOf(ruleId)).toHaveLength(1);
  });

  test('a task of another type does not start the rule', async () => {
    const ruleId = await saveRule(spec.boardId, specRule());
    const other = await ok('planner', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Uma correção',
      typeId: types.web,
    });
    await move('planner', other.number, spec.deliveredId);
    await dispatch();

    expect(await createdFrom(other.id)).toEqual([]);
    expect(await runsOf(ruleId)).toEqual([]);
  });
});

describe('a person’s own move asks them first', () => {
  test('the worker creates nothing until they say Criar, and nothing twice after', async () => {
    const ruleId = await saveRule(spec.boardId, specRule());
    const source = await specTask('Espera o Criar');
    await plan(source.number, types.web, 120);

    await moveOnly('planner', source.number, spec.deliveredId);
    await dispatch();

    expect(await createdFrom(source.id)).toEqual([]);
    expect(await runsOf(ruleId)).toEqual([]);
    const actor = userActor(planner);
    await createRuleTasks(
      db,
      { actor, now: handledAt() },
      { number: source.number, automationId: ruleId },
    );
    await dispatch();
    expect(await createdFrom(source.id)).toHaveLength(1);
    expect(await runsOf(ruleId)).toMatchObject([{ outcome: 'created' }]);
  });

  test('a rule that would create nothing still logs why and tells who moved it', async () => {
    const ruleId = await saveRule(
      spec.boardId,
      specRule({ missingEstimatePolicy: 'skip_and_warn' }),
    );
    const source = await specTask('Sem horas, sem pergunta');

    await moveOnly('planner', source.number, spec.deliveredId);
    await dispatch();

    expect(await runsOf(ruleId)).toMatchObject([
      { outcome: 'skipped', skipReason: 'missing_estimate' },
    ]);
  });
});

describe('which board is the current sprint', () => {
  test('without a sprint covering the day, the highest-numbered board of the stem; never a locked one', async () => {
    await board('Release 8');
    const release9 = await board('Release 9');
    const release10 = await board('Release 10');
    await ok('admin', 'PATCH', `/boards/${release10.id}`, { isLocked: true });
    await saveRule(spec.boardId, specRule({ targetNameStem: 'Release', taskTypeId: null }));
    const source = await specTask('Para a release');

    await move('planner', source.number, spec.deliveredId);
    await dispatch();

    const [created] = await createdFrom(source.id);
    expect(created!.boardId).toBe(release9.id);
  });

  test('no board of that name: nothing is created, and the deliverer and the rule author are told', async () => {
    const hotfix = await board('Hotfix 1');
    const ruleId = await saveRule(
      spec.boardId,
      specRule({ targetNameStem: 'Hotfix', taskTypeId: null }),
    );
    // Renamed after the rule was saved: there is no "Hotfix …" board any more.
    await ok('admin', 'PATCH', `/boards/${hotfix.id}`, { name: 'Correção 1' });
    const source = await specTask('Sem sprint');

    await move('planner', source.number, spec.deliveredId);
    await dispatch();

    expect(await createdFrom(source.id)).toEqual([]);
    expect(await runsOf(ruleId)).toMatchObject([
      { outcome: 'skipped', skipReason: 'no_target_board' },
    ]);
    expect(await noticesFor(planner.id, 'board_automation_not_created')).toContainEqual(
      expect.objectContaining({ taskId: source.id }),
    );
    expect(await noticesFor(admin.id, 'board_automation_not_created')).toContainEqual(
      expect.objectContaining({ taskId: source.id }),
    );
  });
});

describe('when Planejamento lacks hours', () => {
  test('"criar mesmo assim": created without them, and the deliverer and the followers are told', async () => {
    const ruleId = await saveRule(spec.boardId, specRule());
    const source = await specTask('Falta o teste');
    await ok('admin', 'POST', `/tasks/${source.number}/followers`, { userId: follower.id });
    await plan(source.number, types.web, 120);
    await plan(source.number, types.review, 60);

    await move('planner', source.number, spec.deliveredId);
    await dispatch();

    const [created] = await createdFrom(source.id);
    expect(created!.estimateMinutes).toBe(120);
    const chain = await db
      .select()
      .from(taskFollowups)
      .where(eq(taskFollowups.taskId, created!.id))
      .orderBy(asc(taskFollowups.position));
    expect(chain.map((item) => item.maxDurationMinutes)).toEqual([60, null]);
    expect(await runsOf(ruleId)).toMatchObject([
      { outcome: 'created', skipReason: 'missing_estimate', missingEstimateCount: 1 },
    ]);
    for (const userId of [planner.id, follower.id]) {
      expect(await noticesFor(userId, 'board_automation_missing_estimate')).toContainEqual(
        expect.objectContaining({ taskId: created!.id }),
      );
    }
  });

  test('"não criar": nothing is created, and the notice points at the spec task', async () => {
    const ruleId = await saveRule(
      spec.boardId,
      specRule({ missingEstimatePolicy: 'skip_and_warn' }),
    );
    const source = await specTask('Sem horas');
    await ok('admin', 'POST', `/tasks/${source.number}/followers`, { userId: follower.id });

    await move('planner', source.number, spec.deliveredId);
    await dispatch();

    expect(await createdFrom(source.id)).toEqual([]);
    expect(await runsOf(ruleId)).toMatchObject([
      { outcome: 'skipped', skipReason: 'missing_estimate', missingEstimateCount: 3 },
    ]);
    expect(await noticesFor(follower.id, 'board_automation_missing_estimate')).toContainEqual(
      expect.objectContaining({ taskId: source.id }),
    );
  });
});

describe('who the rule acts as', () => {
  test('a saver who can no longer see the target board: nothing is created, and they are told', async () => {
    const own = await board('Planejamento do Fábio');
    const ownDelivered = await stage(own.id, 'Entregue', 'done');
    const target = await board('Sustentação');
    await ok('admin', 'DELETE', `/boards/${own.id}/members/${follower.id}`);
    await ok('admin', 'POST', `/boards/${own.id}/members`, { userId: follower.id, isAdmin: true });
    const ruleId = await saveRule(
      own.id,
      specRule({
        name: 'Bug confirmado → Sustentação',
        triggerStageId: ownDelivered,
        taskTypeId: null,
        targetMode: 'fixed_board',
        targetNameStem: null,
        targetBoardId: target.id,
      }),
      'follower',
    );
    await ok('admin', 'DELETE', `/boards/${target.id}/members/${follower.id}`);
    const source = await ok('planner', 'POST', '/tasks', {
      boardId: own.id,
      projectId,
      title: 'Erro no login',
    });

    await move('planner', source.number, ownDelivered);
    await dispatch();

    expect(await createdFrom(source.id)).toEqual([]);
    expect(await runsOf(ruleId)).toMatchObject([{ outcome: 'skipped', skipReason: 'not_allowed' }]);
    expect(await noticesFor(follower.id, 'board_automation_not_created')).toContainEqual(
      expect.objectContaining({ taskId: source.id }),
    );
  });

  test('saving a rule whose target the saver may not create on is refused', async () => {
    const hidden = await ok('admin', 'POST', '/boards', { name: 'Só da diretoria' });
    const response = await call(
      'planner',
      'POST',
      `/boards/${spec.boardId}/automations`,
      specRule({ targetMode: 'fixed_board', targetNameStem: null, targetBoardId: hidden.id }),
    );
    expect(response.statusCode).toBe(403);
  });
});

describe('loop protection', () => {
  test('a rule never runs for what it caused itself, through another board’s rule', async () => {
    // Especificação's Backlog → Sprint 161, and Sprint 161's Backlog → back to Especificação.
    const sprintBacklog = (await ok('admin', 'GET', `/boards/${sprint161.boardId}`)).stages[0].id;
    const there = await saveRule(
      spec.boardId,
      specRule({
        name: 'Ida',
        triggerStageId: spec.backlogId,
        taskTypeId: null,
        createdTypeId: types.spec,
      }),
    );
    const back = await saveRule(
      sprint161.boardId,
      specRule({
        name: 'Volta',
        triggerStageId: sprintBacklog,
        taskTypeId: null,
        targetMode: 'fixed_board',
        targetNameStem: null,
        targetBoardId: spec.boardId,
        createdTypeId: types.spec,
      }),
    );
    const first = await ok('planner', 'POST', '/tasks', {
      boardId: spec.boardId,
      projectId,
      title: 'Vai e volta',
    });

    await dispatch();

    expect(await runsOf(there)).toMatchObject([
      { outcome: 'created', taskId: first.id },
      { outcome: 'skipped', skipReason: 'loop_stopped' },
    ]);
    expect(await runsOf(back)).toMatchObject([{ outcome: 'created' }]);
  });

  test('a chain of rules stops after 3', async () => {
    const boards = [];
    for (const name of ['Etapa A', 'Etapa B', 'Etapa C', 'Etapa D', 'Etapa E'])
      boards.push(await board(name));
    const rules: string[] = [];
    for (let index = 0; index < 4; index++) {
      rules.push(
        await saveRule(
          boards[index]!.id,
          specRule({
            name: `Passo ${index + 1}`,
            triggerStageId: boards[index]!.backlogId,
            taskTypeId: null,
            targetMode: 'fixed_board',
            targetNameStem: null,
            targetBoardId: boards[index + 1]!.id,
          }),
        ),
      );
    }
    await ok('planner', 'POST', '/tasks', { boardId: boards[0]!.id, projectId, title: 'Corrente' });

    await dispatch();

    for (const ruleId of rules.slice(0, 3))
      expect(await runsOf(ruleId)).toMatchObject([{ outcome: 'created' }]);
    expect(await runsOf(rules[3]!)).toMatchObject([
      { outcome: 'skipped', skipReason: 'loop_stopped' },
    ]);
  });

  test('personal rules still ignore the task a board rule created', async () => {
    const tag = (await ok('admin', 'POST', '/tags', { name: 'Nova na sprint' })).id;
    await ok('admin', 'POST', '/me/automations', {
      name: 'Marcar o que nasce na sprint',
      description: '',
      isEnabled: true,
      trigger: 'task_created',
      actorScope: 'me',
      triggerStageId: null,
      conditions: {
        boardId: sprint161.boardId,
        projectId: null,
        taskTypeId: null,
        stageId: null,
        tag: null,
        urgency: null,
        assignee: null,
        delivery: null,
      },
      actions: [{ kind: 'add_tags', tagIds: [tag] }],
    });
    await saveRule(spec.boardId, specRule({ taskTypeId: null }));
    const source = await specTask('Sem marca');

    await move('planner', source.number, spec.deliveredId);
    await dispatch();

    const [created] = await createdFrom(source.id);
    expect(await db.select().from(taskTags).where(eq(taskTags.taskId, created!.id))).toEqual([]);
  });
});
