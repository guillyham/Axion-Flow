// Tarefas encadeadas on or off, per task (owner, 2026-12-10: "a toggle to enable or disable the
// generation of the nested tasks in 1 command, default is on, when off = doesn't create the chain
// tasks"). `PUT /tasks/:number/chain-enabled` switches it on the main task; off, delivering the
// task offers none of its chain's steps (nor its follow-ups' deliveries the next ones), a delivery
// after a reopen starts no new round, and a "Criar em outro quadro" rule creates nothing from it.
// The steps stay as they were, so turning it on again loses nothing. Each switch goes to the
// Registro as `task.chain_enabled_set`.
import { events, tasks, taskTypes, type Db } from '@rr/db';
import { type BoardAutomationBody, type StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { applyBoardAutomation } from '../commands/board-automation-apply.js';
import { executeCommand } from '../commands/bus.js';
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

const board = { id: '', backlogId: '', doneId: '' };
const otherBoard = { id: '' };
let projectId = '';
const types = {} as Record<'dev' | 'revisao' | 'teste' | 'spec', string>;

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function ok(who: Who, method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown) {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

/** A dev task whose chain is Revisão then Teste. */
function chained(title: string): Promise<any> {
  return ok('member', 'POST', '/tasks', {
    boardId: board.id,
    projectId,
    title,
    typeId: types.dev,
    followups: [{ typeId: types.revisao }, { typeId: types.teste }],
  });
}

const switchChain = (who: Who, number: number, isEnabled: boolean) =>
  call(who, 'PUT', `/tasks/${number}/chain-enabled`, { isEnabled });

const move = (who: Who, number: number, stageId: string) =>
  ok(who, 'POST', `/tasks/${number}/move`, { stageId });

async function switchEvents(taskId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, taskId), eq(events.type, 'task.chain_enabled_set')))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  for (const [who, user] of Object.entries({ admin, member, guest, outsider })) {
    cookies[who as Who] = await loginAs(app, user);
  }
  board.id = (await ok('admin', 'POST', '/boards', { name: 'Produto' })).id;
  otherBoard.id = (await ok('admin', 'POST', '/boards', { name: 'Desenvolvimento' })).id;
  for (const boardId of [board.id, otherBoard.id]) {
    for (const user of [member, guest]) {
      await ok('admin', 'POST', `/boards/${boardId}/members`, { userId: user.id });
    }
  }
  board.doneId = (
    await ok('admin', 'POST', `/boards/${board.id}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).id;
  board.backlogId = (await ok('admin', 'GET', `/boards/${board.id}`)).stages[0].id;
  const typeRow = async (name: string, shortName: string) => {
    const [row] = await db
      .insert(taskTypes)
      .values({ companyId: admin.companyId, name, shortName, isChainable: true })
      .returning();
    return row!.id;
  };
  types.dev = await typeRow('Desenvolvimento', 'DEV');
  types.revisao = await typeRow('Revisão', 'REV');
  types.teste = await typeRow('Teste', 'TESTE');
  types.spec = await typeRow('Especificação', 'ESP');
});

afterAll(async () => {
  await t.close();
});

describe('switching a task’s chain', () => {
  test('a task starts on; off and on again each go to the Registro', async () => {
    const main = await chained('Liga e desliga');
    expect(main.chain.isEnabled).toBe(true);

    expect((await switchChain('member', main.number, false)).status).toBe(204);
    expect((await ok('member', 'GET', `/tasks/${main.number}`)).chain.isEnabled).toBe(false);
    expect((await switchChain('member', main.number, true)).status).toBe(204);

    const switched = await switchEvents(main.id);
    expect(switched.map((event) => event.payload)).toEqual([
      { isEnabled: false },
      { isEnabled: true },
    ]);
  });

  test('the same value again changes nothing and writes nothing', async () => {
    const main = await chained('Sem mudança');

    expect((await switchChain('member', main.number, true)).status).toBe(204);

    expect(await switchEvents(main.id)).toEqual([]);
  });

  test('a follow-up task shows its main task’s switch, and may not switch it (409)', async () => {
    const main = await chained('Principal desligada');
    const delivered = await move('member', main.number, board.doneId);
    const followup = await ok('member', 'POST', `/followups/${delivered.nextFollowup.id}/create`);
    await switchChain('member', main.number, false);

    expect((await ok('member', 'GET', `/tasks/${followup.number}`)).chain.isEnabled).toBe(false);
    expect((await switchChain('member', followup.number, true)).status).toBe(409);
  });

  test('a guest may not switch it; someone who does not see the task gets 404', async () => {
    const main = await chained('Só quem edita');

    expect((await switchChain('guest', main.number, false)).status).toBe(403);
    expect((await switchChain('outsider', main.number, false)).status).toBe(404);
  });
});

describe('a chain switched off', () => {
  test('delivering the task offers nothing; its steps stay as they were', async () => {
    const main = await chained('Entrega sem cadeia');
    await switchChain('member', main.number, false);

    const delivered = await move('member', main.number, board.doneId);

    expect(delivered.nextFollowup).toBeNull();
    const chain = (await ok('member', 'GET', `/tasks/${main.number}`)).chain;
    expect(chain.followups.map((step: any) => [step.typeId, step.task])).toEqual([
      [types.revisao, null],
      [types.teste, null],
    ]);
  });

  test('a follow-up’s delivery offers nothing either while its main task’s is off', async () => {
    const main = await chained('Seguinte sem cadeia');
    const delivered = await move('member', main.number, board.doneId);
    const review = await ok('member', 'POST', `/followups/${delivered.nextFollowup.id}/create`);
    await switchChain('member', main.number, false);

    const reviewDelivered = await move('member', review.number, board.doneId);

    expect(reviewDelivered.nextFollowup).toBeNull();
  });

  test('a delivery after a reopen starts no new round', async () => {
    const main = await chained('Reaberta sem cadeia');
    const first = await move('member', main.number, board.doneId);
    await ok('member', 'POST', `/followups/${first.nextFollowup.id}/create`);
    await move('admin', main.number, board.backlogId);
    await switchChain('member', main.number, false);

    const again = await move('member', main.number, board.doneId);

    expect(again.nextFollowup).toBeNull();
    const chain = (await ok('member', 'GET', `/tasks/${main.number}`)).chain;
    expect(chain.followups.every((step: any) => step.round === 1)).toBe(true);
  });

  test('on again, the next delivery offers the first step as before', async () => {
    const main = await chained('Volta a ligar');
    await switchChain('member', main.number, false);
    await move('member', main.number, board.doneId);
    await move('admin', main.number, board.backlogId);
    await switchChain('member', main.number, true);

    const delivered = await move('member', main.number, board.doneId);

    expect(delivered.nextFollowup?.typeName).toBe('Revisão');
  });

  test('a "Criar em outro quadro" rule creates nothing from the task', async () => {
    const rule: BoardAutomationBody = {
      name: 'Especificação pronta → Desenvolvimento',
      isEnabled: true,
      triggerStageId: board.doneId,
      taskTypeId: types.spec,
      targetMode: 'fixed_board',
      targetNameStem: null,
      targetBoardId: otherBoard.id,
      createdTypeId: types.dev,
      missingEstimatePolicy: 'create_and_warn',
    };
    const saved = await ok('admin', 'POST', `/boards/${board.id}/automations`, rule);
    const source = await ok('member', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Especificação desligada',
      typeId: types.spec,
    });
    await switchChain('member', source.number, false);
    await move('member', source.number, board.doneId);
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

    expect(result).toBeNull();
    const created = await db.select().from(tasks).where(eq(tasks.boardId, otherBoard.id));
    expect(created).toEqual([]);
  });
});
