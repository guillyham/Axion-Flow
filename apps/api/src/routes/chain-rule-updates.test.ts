// A board's Tarefas seguintes rule reaches the tasks that exist already (owner, 2026-12-11: "same
// behavior" as Criar em outro quadro): saving it brings the steps still to be created of every open
// task it fits in line, and what was decided on one task stays. The save only asks for it; the
// worker's pass does it (`updateTasksToSavedRules`), which `saveRule` here runs at once.
import { boardChainRuleUpdates, events, type Db } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { updateTasksToSavedRules } from '../commands/chain-rule-update-pass.js';
import { tasksOffTheirChainRule } from '../commands/chain-rule-updates.js';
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
const cookies = {} as Record<'admin' | 'member' | 'outsider', string>;
type Who = keyof typeof cookies;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

type TestBoard = { id: string; backlogId: string; doneId: string };
let board: TestBoard;
let otherBoard: TestBoard;
let projectId = '';
const types = { web: '', review: '', test: '', deploy: '', plain: '' };

async function call(who: Who, method: Method, path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function ok(who: Who, method: Method, path: string, payload?: object) {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

type Step = string | { typeId: string; maxDurationMinutes: number };

/** The board's rule for web tasks: these steps in order; none deletes it. */
const putRule = (steps: Step[], boardId = board.id) =>
  ok('admin', 'PUT', `/boards/${boardId}/chain-rules`, {
    rules:
      steps.length === 0
        ? []
        : [
            {
              triggerTypeId: types.web,
              followups: steps.map((step) => (typeof step === 'string' ? { typeId: step } : step)),
            },
          ],
  });

const runPass = () => updateTasksToSavedRules({ db, now: t.clock.now, pauseMs: 0 });

/** Saves the rule and lets the worker's pass finish. */
async function saveRule(steps: Step[], boardId = board.id) {
  await putRule(steps, boardId);
  return runPass();
}

const newTask = (title: string, extra: object = {}) =>
  ok('member', 'POST', '/tasks', {
    boardId: board.id,
    projectId,
    title,
    typeId: types.web,
    ...extra,
  });

const getTask = (number: number) => ok('member', 'GET', `/tasks/${number}`);
const move = (number: number, stageId: string, extra: object = {}) =>
  ok('member', 'POST', `/tasks/${number}/move`, { stageId, ...extra });
const create = (followupId: string) => ok('member', 'POST', `/followups/${followupId}/create`);

async function chainOf(number: number) {
  return (await getTask(number)).chain.followups;
}

/** The chain's steps as type ids; a created one as its task's number. */
async function steps(number: number, round = 1) {
  return (await chainOf(number))
    .filter((step: any) => step.round === round)
    .map((step: any) => step.task?.number ?? step.typeId);
}

const chainEvents = async (taskId: string) =>
  (await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, taskId), eq(events.type, 'task.chain_set')))
    .orderBy(asc(events.seq))) as StoredEvent[];

async function newBoard(name: string): Promise<TestBoard> {
  const { id } = await ok('admin', 'POST', '/boards', { name, memberIds: [member.id] });
  const stage = { name: 'Entregue', timeBehaviour: 'done' };
  const done = await ok('admin', 'POST', `/boards/${id}/stages`, stage);
  const { stages } = await ok('admin', 'GET', `/boards/${id}`);
  return { id, backlogId: stages[0].id, doneId: done.id };
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  const outsider = await createTestUser(db, admin, { role: 'member', name: 'Olga de Fora' });
  for (const [who, user] of Object.entries({ admin, member, outsider }))
    cookies[who as Who] = await loginAs(app, user);
  for (const [key, name] of [
    ['web', 'Implementação Web'],
    ['review', 'Revisar o código'],
    ['test', 'Testar funcionalidade'],
    ['deploy', 'Publicar'],
    ['plain', 'Reunião'],
  ] as const)
    types[key] = (await ok('admin', 'POST', '/task-types', { name })).id;
  const client = await ok('admin', 'POST', '/clients', { name: 'Cliente Exemplo' });
  projectId = (await ok('admin', 'POST', '/projects', { clientId: client.id, name: 'Portal' })).id;
});

/** A board of its own per test: a board remembers the rules it had. */
beforeEach(async () => {
  board = await newBoard('Sprint 161');
  otherBoard = await newBoard('Sprint 162');
});

afterAll(async () => {
  await t?.close();
});

describe('a saved rule and the tasks it fits', () => {
  test('a task without steps gets them, and its Registro says who saved the rule', async () => {
    const task = await newTask('Antes da regra');

    await saveRule([types.review, types.test]);

    expect(await steps(task.number)).toEqual([types.review, types.test]);
    const [set] = await chainEvents(task.id);
    expect(set).toMatchObject({
      actorType: 'user',
      actorId: admin.id,
      payload: { before: [], isRuleUpdate: true },
    });
  });

  test('running it again changes nothing and writes nothing', async () => {
    const task = await newTask('Duas vezes');
    const first = await saveRule([types.review]);
    await putRule([types.review, types.test]);
    await putRule([types.review]);

    const second = await runPass();

    expect([first.updated, second.updated]).toEqual([1, 0]);
    expect(await chainEvents(task.id)).toHaveLength(1);
  });

  test('steps are added, removed and moved, and a limit of the rule follows it', async () => {
    await saveRule([{ typeId: types.review, maxDurationMinutes: 60 }, types.test]);
    const task = await newTask('Muda com a regra');

    await saveRule([types.deploy, { typeId: types.review, maxDurationMinutes: 90 }]);

    const chain = await chainOf(task.number);
    expect(chain.map((step: any) => [step.typeId, step.maxDurationMinutes])).toEqual([
      [types.deploy, null],
      [types.review, 90],
    ]);
  });

  test('a step keeps the person, title and limit it was given on the task', async () => {
    await saveRule([{ typeId: types.review, maxDurationMinutes: 60 }]);
    const task = await newTask('Planejada', {
      followupDetails: [
        {
          typeId: types.review,
          title: 'Revisar com calma',
          maxDurationMinutes: 45,
          plannedAssigneeId: member.id,
        },
      ],
    });

    await saveRule([types.test, { typeId: types.review, maxDurationMinutes: 90 }]);

    const [, review] = await chainOf(task.number);
    expect(review).toMatchObject({
      typeId: types.review,
      plannedTitle: 'Revisar com calma',
      maxDurationMinutes: 45,
      plannedAssignee: { id: member.id },
    });
  });

  test('a deleted rule takes its steps away, but not one planned for a person', async () => {
    await saveRule([types.review, types.test]);
    const task = await newTask('Regra apagada');
    const [, test] = await chainOf(task.number);
    await ok('member', 'PUT', `/followups/${test.id}/planned-assignee`, { userId: member.id });

    await saveRule([]);

    expect(await steps(task.number)).toEqual([types.test]);
  });

  test('a type the board never had a rule for keeps its steps', async () => {
    await saveRule([types.review]);
    const task = await newTask('Sem regra', {
      typeId: types.plain,
      followups: [],
    });
    await ok('member', 'PUT', `/tasks/${task.number}/chain-steps`, {
      steps: [{ typeId: types.deploy, isOngoing: false }],
    });

    await saveRule([types.test]);

    expect(await steps(task.number)).toEqual([types.deploy]);
  });

  test('"Copiar de outro quadro…" reaches the tasks of the board it copies to', async () => {
    await saveRule([types.review], otherBoard.id);
    const task = await newTask('Regra copiada');

    await ok('admin', 'POST', `/boards/${board.id}/automations/copy`, {
      fromBoardId: otherBoard.id,
      mode: 'replace',
    });
    await runPass();

    expect(await steps(task.number)).toEqual([types.review]);
  });
});

describe('steps decided on the task', () => {
  test('changed by hand, they stay; the rule’s steps again give the task back to it', async () => {
    await saveRule([types.review, types.test]);
    const task = await newTask('Etapas próprias');
    const setSteps = (typeIds: string[]) =>
      ok('member', 'PUT', `/tasks/${task.number}/chain-steps`, {
        steps: typeIds.map((typeId) => ({ typeId, isOngoing: false })),
      });

    await setSteps([types.review]);
    await saveRule([types.test, types.deploy]);
    const own = await steps(task.number);
    await setSteps([types.test, types.deploy]);
    await saveRule([types.deploy]);

    expect(own).toEqual([types.review]);
    expect(await steps(task.number)).toEqual([types.deploy]);
  });

  test('a step made Contínua stays so, and the task still follows the rule', async () => {
    await saveRule([types.review]);
    const task = await newTask('Contínua');
    await ok('member', 'PUT', `/tasks/${task.number}/chain-steps`, {
      steps: [{ typeId: types.review, isOngoing: true }],
    });

    await saveRule([types.review, types.test]);

    const chain = await chainOf(task.number);
    expect(chain.map((step: any) => [step.typeId, step.isOngoing])).toEqual([
      [types.review, true],
      [types.test, false],
    ]);
  });

  test('a task created with "Seguir a automação" off stays without steps', async () => {
    await saveRule([types.review]);
    const task = await newTask('Sem a automação', { applyChainRule: false });

    await saveRule([types.review, types.test]);

    expect(await steps(task.number)).toEqual([]);
  });

  test('a task whose Tarefas encadeadas are off gets the steps and stays off', async () => {
    const task = await newTask('Desligada');
    await ok('member', 'PUT', `/tasks/${task.number}/chain-enabled`, { isEnabled: false });

    await saveRule([types.review]);

    const { chain } = await getTask(task.number);
    expect([chain.isEnabled, chain.followups.length]).toEqual([false, 1]);
  });
});

describe('chains already begun', () => {
  test('a finished task stays as it was', async () => {
    await saveRule([types.review]);
    const task = await newTask('Entregue');
    await move(task.number, board.doneId);

    await saveRule([types.test]);

    expect(await steps(task.number)).toEqual([types.review]);
  });

  test('while a next task is open, the steps after it follow the rule; it stays, once', async () => {
    await saveRule([types.review, types.test]);
    const task = await newTask('Em revisão');
    const { nextFollowup } = await move(task.number, board.doneId);
    const review = await create(nextFollowup.id);

    await saveRule([types.deploy, types.review]);

    expect(await steps(task.number)).toEqual([review.number, types.deploy]);
    const delivered = await move(review.number, board.doneId);
    expect(delivered.nextFollowup.typeName).toBe('Publicar');
  });

  test('a next task created by hand before the delivery is not created twice', async () => {
    await saveRule([types.review]);
    const task = await newTask('Criada antes');
    const [first] = await chainOf(task.number);
    const review = await create(first.id);

    await saveRule([types.review, types.test]);

    expect(await steps(task.number)).toEqual([review.number, types.test]);
  });

  test('a next task never gets a chain of its own', async () => {
    await saveRule([types.review]);
    const main = await newTask('Principal');
    const [first] = await chainOf(main.number);
    const review = await create(first.id);
    await ok('member', 'PATCH', `/tasks/${review.number}`, { typeId: types.web });

    await saveRule([types.test]);

    expect((await getTask(review.number)).chain.main.number).toBe(main.number);
    expect(await chainEvents(review.id)).toEqual([]);
  });

  test('a reopened task keeps its first round, and its next one follows the rule', async () => {
    await saveRule([types.review]);
    const task = await newTask('Reaberta', { assigneeIds: [member.id] });
    const { nextFollowup } = await move(task.number, board.doneId);
    const review = await create(nextFollowup.id);
    await move(review.number, board.doneId);
    await move(task.number, board.backlogId);

    await saveRule([types.test, types.deploy]);
    const firstRound = await steps(task.number);
    const again = await move(task.number, board.doneId);

    expect(firstRound).toEqual([review.number]);
    expect(again.nextFollowup.typeName).toBe('Testar funcionalidade');
    expect(await steps(task.number, 2)).toEqual([types.test, types.deploy]);
  });

  test('a task reopened before any next task was created takes the rule saved meanwhile', async () => {
    await saveRule([types.review]);
    const task = await newTask('Reaberta sem seguinte', { assigneeIds: [member.id] });
    await move(task.number, board.doneId);
    await saveRule([types.test]);

    await move(task.number, board.backlogId);

    expect(await steps(task.number)).toEqual([types.test]);
  });
});

describe('a task that meets a rule by changing', () => {
  test('its type: the steps of the rule for the new type', async () => {
    await saveRule([types.review]);
    const task = await newTask('Vira web', { typeId: types.plain });

    await ok('member', 'PATCH', `/tasks/${task.number}`, { typeId: types.web });

    expect(await steps(task.number)).toEqual([types.review]);
  });

  test('its board: that board’s steps, or its own where there is no rule', async () => {
    await saveRule([types.review]);
    await saveRule([types.test], otherBoard.id);
    const withoutRules = await newBoard('Ideias');
    const task = await newTask('Muda de quadro');
    const moveTo = (to: TestBoard) => move(task.number, to.backlogId, { boardId: to.id });

    await moveTo(withoutRules);
    const there = await steps(task.number);
    await moveTo(otherBoard);

    expect(there).toEqual([types.review]);
    expect(await steps(task.number)).toEqual([types.test]);
  });
});

describe('who may, and the pass itself', () => {
  test('someone who may not change the board’s rules changes no task either', async () => {
    const task = await newTask('Intocada');
    const body = { rules: [{ triggerTypeId: types.web, followups: [{ typeId: types.review }] }] };

    const asMember = await call('member', 'PUT', `/boards/${board.id}/chain-rules`, body);
    const asOutsider = await call('outsider', 'PUT', `/boards/${board.id}/chain-rules`, body);
    await runPass();

    expect([asMember.status, asOutsider.status]).toEqual([403, 404]);
    expect(await steps(task.number)).toEqual([]);
  });

  test('the save answers how many tasks it reaches', async () => {
    await newTask('Primeira');
    await newTask('Segunda');
    await newTask('De outro tipo', { typeId: types.plain });

    const saved = await putRule([types.review]);

    expect(saved.tasksToUpdate).toBe(2);
    await runPass();
    expect(await tasksOffTheirChainRule(db, board.id)).toEqual([]);
  });

  test('a task that fails leaves the board waiting, and the others done', async () => {
    const broken = await newTask('Com defeito');
    const fine = await newTask('Sem defeito');
    await putRule([types.review]);
    const failures: string[] = [];
    const failing = new Proxy(db, {
      get(target, key, receiver) {
        if (key !== 'transaction') return Reflect.get(target, key, receiver);
        return (...args: Parameters<Db['transaction']>) => {
          if (failures.length === 0 && !hasTried) {
            hasTried = true;
            throw new Error('database gone');
          }
          return target.transaction(...args);
        };
      },
    });
    let hasTried = false;

    const pass = await updateTasksToSavedRules({
      db: failing,
      now: t.clock.now,
      pauseMs: 0,
      onFailure: ({ taskId }) => failures.push(taskId),
    });

    expect(pass).toEqual({ updated: 1, hasFailed: true });
    expect(failures).toEqual([broken.id]);
    expect(await steps(fine.number)).toEqual([types.review]);
    expect(await waiting()).toEqual([board.id]);
    await runPass();
    expect(await steps(broken.number)).toEqual([types.review]);
    expect(await waiting()).toEqual([]);
  });

  test('a save during the pass leaves the board waiting for the next one', async () => {
    const task = await newTask('Duas gravações');
    await putRule([types.review]);

    let hasSavedAgain = false;
    await updateTasksToSavedRules({
      db,
      pauseMs: 0,
      now: () => {
        if (!hasSavedAgain) void (secondSave = putRule([types.test]));
        hasSavedAgain = true;
        return t.clock.now();
      },
    });
    await secondSave;
    await runPass();

    expect(await steps(task.number)).toEqual([types.test]);
    expect(await waiting()).toEqual([]);
  });
});

let secondSave: Promise<unknown> = Promise.resolve();

async function waiting() {
  const rows = await db.select({ id: boardChainRuleUpdates.boardId }).from(boardChainRuleUpdates);
  return rows.map((row) => row.id);
}
