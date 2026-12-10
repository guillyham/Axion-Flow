// Changing one task's own chain in Tarefas encadeadas (owner, 2026-12-10: "a per task option, set a
// stage ongoing and remove/add stage"): the steps still to be created of the main task's latest
// round, sent in order with `PUT /tasks/:number/chain-steps`. A step can be removed, added (any
// type of the company, at the end), moved, or made Contínua (no hours; its task is created as
// Contínua). Created steps are a record and stay first. The board's chain rule and the type stay
// as they are. Every change goes to the main task's Registro as `task.chain_set`.
import { events, taskTypes, type Db } from '@rr/db';
import { type StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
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

let boardId = '';
let projectId = '';
let doneId = '';
const types = {} as Record<'dev' | 'revisao' | 'teste' | 'avulsa', string>;

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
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

/** A dev task whose chain is Revisão (60 min) then Teste (no limit). */
async function chained(title: string): Promise<any> {
  const res = await call('member', 'POST', '/tasks', {
    boardId,
    projectId,
    title,
    typeId: types.dev,
    followups: [{ typeId: types.revisao, maxDurationMinutes: 60 }, { typeId: types.teste }],
  });
  expect(res.status).toBe(201);
  return res.body;
}

function setSteps(who: Who, number: number, steps: { typeId: string; isOngoing?: boolean }[]) {
  return call(who, 'PUT', `/tasks/${number}/chain-steps`, {
    steps: steps.map((step) => ({ isOngoing: false, ...step })),
  });
}

async function chainOf(number: number) {
  return (await call('member', 'GET', `/tasks/${number}`)).body.chain.followups as any[];
}

async function chainSetEvents(taskId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, taskId), eq(events.type, 'task.chain_set')))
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
  const board = (await call('admin', 'POST', '/boards', { name: 'Produto' })).body;
  boardId = board.id;
  for (const user of [member, guest]) {
    await call('admin', 'POST', `/boards/${boardId}/members`, { userId: user.id });
  }
  doneId = (
    await call('admin', 'POST', `/boards/${boardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).body.id;
  const typeRow = async (name: string, shortName: string, isChainable: boolean) => {
    const [row] = await db
      .insert(taskTypes)
      .values({ companyId: admin.companyId, name, shortName, isChainable })
      .returning();
    return row!.id;
  };
  types.dev = await typeRow('Desenvolvimento', 'dev', false);
  types.revisao = await typeRow('Revisão', 'REV', true);
  types.teste = await typeRow('Teste', 'TESTE', true);
  types.avulsa = await typeRow('Avulsa', 'AV', false);
});

afterAll(async () => {
  await t.close();
});

describe('removing, adding and moving steps', () => {
  test('a step removed is no longer in the chain, and the Registro says what changed', async () => {
    const main = await chained('Sem revisão');

    const res = await setSteps('member', main.number, [{ typeId: types.teste }]);

    expect(res.status).toBe(204);
    const chain = await chainOf(main.number);
    expect(chain.map((step) => step.typeId)).toEqual([types.teste]);
    const [changed] = await chainSetEvents(main.id);
    expect(changed!.payload).toMatchObject({
      before: [{ typeId: types.revisao }, { typeId: types.teste }],
      after: [{ typeId: types.teste }],
    });
  });

  test('a step of any type is added at the end, even one the new-task form does not chain', async () => {
    const main = await chained('Com avulsa');

    await setSteps('member', main.number, [
      { typeId: types.revisao },
      { typeId: types.teste },
      { typeId: types.avulsa },
    ]);

    const chain = await chainOf(main.number);
    expect(chain.map((step) => [step.typeName, step.position])).toEqual([
      ['Revisão', 0],
      ['Teste', 1],
      ['Avulsa', 2],
    ]);
  });

  test('moving a step keeps what was planned for it: its limit and its person', async () => {
    const main = await chained('Teste antes');
    const review = (await chainOf(main.number))[0];
    await call('member', 'PUT', `/followups/${review.id}/planned-assignee`, { userId: member.id });

    await setSteps('member', main.number, [{ typeId: types.teste }, { typeId: types.revisao }]);

    const chain = await chainOf(main.number);
    expect(chain.map((step) => step.typeName)).toEqual(['Teste', 'Revisão']);
    expect(chain[1]).toMatchObject({
      id: review.id,
      maxDurationMinutes: 60,
      plannedAssignee: { id: member.id },
    });
  });

  test('the same steps again change nothing and write nothing', async () => {
    const main = await chained('Igual');

    await setSteps('member', main.number, [{ typeId: types.revisao }, { typeId: types.teste }]);

    expect(await chainSetEvents(main.id)).toEqual([]);
  });

  test('a task without a chain gets one', async () => {
    const res = await call('member', 'POST', '/tasks', {
      boardId,
      projectId,
      title: 'Sem cadeia',
      typeId: types.dev,
    });

    await setSteps('member', res.body.number, [{ typeId: types.teste }]);

    const chain = await chainOf(res.body.number);
    expect(chain.map((step) => [step.typeName, step.round])).toEqual([['Teste', 1]]);
  });
});

describe('a Contínua step', () => {
  test('has no hours, and its task is created as Contínua', async () => {
    const main = await chained('Revisão contínua');

    await setSteps('member', main.number, [
      { typeId: types.revisao, isOngoing: true },
      { typeId: types.teste },
    ]);
    const chain = await chainOf(main.number);
    expect(chain[0]).toMatchObject({ isOngoing: true, maxDurationMinutes: null });
    expect(chain[1]).toMatchObject({ isOngoing: false });

    const created = await call('member', 'POST', `/followups/${chain[0].id}/create`);

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ isOngoing: true, estimateMinutes: null });
    const [changed] = await chainSetEvents(main.id);
    expect(changed!.payload).toMatchObject({
      after: [{ typeId: types.revisao, isOngoing: true }, { typeId: types.teste }],
    });
  });
});

describe('what may not change', () => {
  test('a created step stays: its type may not come again, and the rest come after it', async () => {
    const main = await chained('Revisão criada');
    const [review] = await chainOf(main.number);
    await call('member', 'POST', `/followups/${review.id}/create`);

    const again = await setSteps('member', main.number, [{ typeId: types.revisao }]);
    const after = await setSteps('member', main.number, [{ typeId: types.avulsa }]);

    expect(again.status).toBe(422);
    expect(again.body.error.code).toBe('invalid_followup');
    expect(after.status).toBe(204);
    const chain = await chainOf(main.number);
    expect(chain.map((step) => [step.typeName, step.task === null])).toEqual([
      ['Revisão', false],
      ['Avulsa', true],
    ]);
  });

  test('an unknown type → 422; a type twice or too many steps → 400', async () => {
    const main = await chained('Tipos errados');

    const unknown = await setSteps('member', main.number, [
      { typeId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' },
    ]);
    const twice = await setSteps('member', main.number, [
      { typeId: types.teste },
      { typeId: types.teste },
    ]);

    expect(unknown.status).toBe(422);
    expect(unknown.body.error.code).toBe('invalid_followup');
    expect(twice.status).toBe(400);
  });

  test('only the main task’s chain changes, from the main task', async () => {
    const main = await chained('Principal');
    const [review] = await chainOf(main.number);
    const followup = (await call('member', 'POST', `/followups/${review.id}/create`)).body;

    const res = await setSteps('member', followup.number, [{ typeId: types.teste }]);

    expect(res.status).toBe(409);
  });

  test('a guest may not change it; someone who does not see the task gets 404', async () => {
    const main = await chained('Só quem edita');

    expect((await setSteps('guest', main.number, [])).status).toBe(403);
    expect((await setSteps('outsider', main.number, [])).status).toBe(404);
  });

  test('a delivered main task’s chain still changes: its steps are still to be created', async () => {
    const main = await chained('Entregue');
    await call('member', 'POST', `/tasks/${main.number}/move`, { stageId: doneId });

    const res = await setSteps('member', main.number, [{ typeId: types.teste }]);

    expect(res.status).toBe(204);
  });
});
