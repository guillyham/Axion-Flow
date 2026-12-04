// Chain rounds (spec §22, decided 2026-11-28): a main task delivered again after a reopen, whose
// chain's first follow-up already exists, is offered the first step of a new round of the same
// chain. Nothing is created until the person asks for it; the old round is left as it is.
import { events, taskFollowups, taskTypes, type Db } from '@rr/db';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let cookie: string;
let board: any;
let projectId: string;
let backlogId: string;
let doneId: string;
let abortedId: string;
const types = {} as Record<'revisao' | 'teste', string>;

type Reply = { status: number; body: any };

async function call(method: 'GET' | 'POST', path: string, payload?: object): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function ok(method: 'GET' | 'POST', path: string, payload?: object): Promise<any> {
  const res = await call(method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

const move = (number: number, stageId: string) => ok('POST', `/tasks/${number}/move`, { stageId });
const create = (followupId: string) => ok('POST', `/followups/${followupId}/create`);

/** A main task with Revisão (60 min) then Teste. */
const chained = (title: string) =>
  ok('POST', '/tasks', {
    boardId: board.id,
    projectId,
    title,
    followups: [{ typeId: types.revisao, maxDurationMinutes: 60 }, { typeId: types.teste }],
  });

/** Delivered, its Revisão created, then reopened: ready for a second delivery. */
async function deliveredOnceAndReopened(title: string) {
  const main = await chained(title);
  const first = await move(main.number, doneId);
  const revisao = await create(first.nextFollowup.id);
  await move(main.number, backlogId);
  return { main, revisao, round1: first.nextFollowup };
}

async function itemsOf(taskId: string) {
  return db
    .select({
      round: taskFollowups.round,
      position: taskFollowups.position,
      typeId: taskFollowups.typeId,
      maxDurationMinutes: taskFollowups.maxDurationMinutes,
      created: taskFollowups.createdTaskId,
    })
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, taskId))
    .orderBy(asc(taskFollowups.round), asc(taskFollowups.position));
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  board = await ok('POST', '/boards', { name: 'Produto' });
  backlogId = board.stages[0].id;
  const stage = async (name: string, isAborted: boolean) =>
    (await ok('POST', `/boards/${board.id}/stages`, { name, timeBehaviour: 'done', isAborted }))
      .id as string;
  abortedId = await stage('Abortada', true);
  doneId = await stage('Entregue', false);
  const rows = await db
    .insert(taskTypes)
    .values([
      { companyId: admin.companyId, name: 'Revisão', shortName: 'REVISÃO', isChainable: true },
      { companyId: admin.companyId, name: 'Teste', shortName: 'TESTE', isChainable: true },
    ])
    .returning();
  types.revisao = rows[0]!.id;
  types.teste = rows[1]!.id;
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('chain rounds', () => {
  test('a first delivery offers the chain’s first follow-up, as before, in round 1', async () => {
    const main = await chained('Primeira entrega');

    const delivered = await move(main.number, doneId);

    expect(delivered.nextFollowup).toEqual({
      id: main.chain.followups[0].id,
      title: `[REVISÃO] ${main.number} - Primeira entrega`,
      typeName: 'Revisão',
    });
    expect((await itemsOf(main.id)).map((item) => item.round)).toEqual([1, 1]);
  });

  test('delivered again after a reopen, it is offered the first step of a new round', async () => {
    const { main } = await deliveredOnceAndReopened('Página de preços');

    const again = await move(main.number, doneId);

    expect(again.nextFollowup).toEqual({
      id: expect.any(String),
      title: `[REVISÃO] ${main.number} - Página de preços`,
      typeName: 'Revisão',
    });
    expect(await itemsOf(main.id)).toEqual([
      expect.objectContaining({ round: 1, position: 0, created: expect.any(String) }),
      expect.objectContaining({ round: 1, position: 1, created: null }),
      { round: 2, position: 0, typeId: types.revisao, maxDurationMinutes: 60, created: null },
      { round: 2, position: 1, typeId: types.teste, maxDurationMinutes: null, created: null },
    ]);
  });

  test('the new round is written with its event, and creates nothing by itself', async () => {
    const { main } = await deliveredOnceAndReopened('Com evento');

    await move(main.number, doneId);

    const written = await db.select().from(events).where(eq(events.entityId, main.id));
    const started = written.find((row) => row.type === 'task.chain_round_started');
    expect(started?.payload).toEqual({
      round: 2,
      items: [
        { id: expect.any(String), typeId: types.revisao, maxDurationMinutes: 60 },
        { id: expect.any(String), typeId: types.teste, maxDurationMinutes: null },
      ],
    });
    const created = written.filter((row) => row.type === 'task.created');
    expect(created).toHaveLength(1);
  });

  test('inside the new round the chain stays sequential', async () => {
    const { main } = await deliveredOnceAndReopened('Sequencial');
    const again = await move(main.number, doneId);

    const second = await create(again.nextFollowup.id);
    const delivered = await move(second.number, doneId);

    expect(second.title).toBe(`[REVISÃO] ${main.number} - Sequencial`);
    expect(delivered.nextFollowup.typeName).toBe('Teste');
    const [, , , round2Teste] = await db
      .select({ id: taskFollowups.id })
      .from(taskFollowups)
      .where(eq(taskFollowups.taskId, main.id))
      .orderBy(asc(taskFollowups.round), asc(taskFollowups.position));
    expect(delivered.nextFollowup.id).toBe(round2Teste!.id);
  });

  test('the old round is left alone: its next step is still offered by its own follow-up', async () => {
    const { main, revisao } = await deliveredOnceAndReopened('Rodada antiga');
    await move(main.number, doneId);

    const delivered = await move(revisao.number, doneId);

    const round1Teste = main.chain.followups[1].id;
    expect(delivered.nextFollowup.id).toBe(round1Teste);
    expect((await create(round1Teste)).title).toBe(`[TESTE] ${main.number} - Rodada antiga`);
  });

  test('each item can be created once: 409 already_created on the second try', async () => {
    const { main } = await deliveredOnceAndReopened('Duas vezes');
    const again = await move(main.number, doneId);
    await create(again.nextFollowup.id);

    const twice = await call('POST', `/followups/${again.nextFollowup.id}/create`);

    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('already_created');
  });

  test('while a round’s first step is still to be created, a new delivery offers it again', async () => {
    const { main } = await deliveredOnceAndReopened('Agora não');
    const second = await move(main.number, doneId);
    await move(main.number, backlogId);

    const third = await move(main.number, doneId);

    expect(third.nextFollowup.id).toBe(second.nextFollowup.id);
    expect((await itemsOf(main.id)).map((item) => item.round)).toEqual([1, 1, 2, 2]);
  });

  test('a first delivery whose follow-up was never created offers that one, no new round', async () => {
    const main = await chained('Sem pressa');
    const first = await move(main.number, doneId);
    await move(main.number, backlogId);

    const again = await move(main.number, doneId);

    expect(again.nextFollowup.id).toBe(first.nextFollowup.id);
    expect((await itemsOf(main.id)).map((item) => item.round)).toEqual([1, 1]);
  });

  test('an aborted stage never prompts, and starts no round', async () => {
    const { main } = await deliveredOnceAndReopened('Desistimos');

    const dropped = await move(main.number, abortedId);

    expect(dropped.nextFollowup).toBeNull();
    expect((await itemsOf(main.id)).map((item) => item.round)).toEqual([1, 1]);
  });

  test('the task’s chain lists every round’s items with their round', async () => {
    const { main } = await deliveredOnceAndReopened('Listada');
    await move(main.number, doneId);

    const got = await ok('GET', `/tasks/${main.number}`);

    expect(
      got.chain.followups.map((item: any) => [item.round, item.position, item.task !== null]),
    ).toEqual([
      [1, 0, true],
      [1, 1, false],
      [2, 0, false],
      [2, 1, false],
    ]);
  });

  test('"Entregar" in bulk offers the new round too', async () => {
    const { main } = await deliveredOnceAndReopened('Em lote');

    const bulk = await ok('POST', '/tasks/bulk', {
      numbers: [main.number],
      action: { kind: 'deliver' },
    });

    expect(bulk.nextFollowups).toEqual([
      {
        number: main.number,
        followup: expect.objectContaining({ title: `[REVISÃO] ${main.number} - Em lote` }),
      },
    ]);
  });
});
