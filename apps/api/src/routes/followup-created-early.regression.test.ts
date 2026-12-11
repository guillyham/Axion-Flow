// Regression (owner, 2026-12-11): the next task of a chain was created by hand, before the main task
// was delivered. The delivery took the existing follow-up for a sign of an earlier delivery, started
// a new round of the chain and asked "Criar a próxima tarefa?" for a task that already existed.
import { events, taskFollowups, taskTypes, type Db } from '@rr/db';
import { and, asc, eq } from 'drizzle-orm';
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
let boardId: string;
let projectId: string;
let workingId: string;
let doneId: string;
let abortedId: string;
let reviewTypeId: string;

async function ok(method: 'GET' | 'POST', path: string, payload?: object): Promise<any> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json();
}

const move = (number: number, stageId: string) => ok('POST', `/tasks/${number}/move`, { stageId });
const createFollowup = (id: string) => ok('POST', `/followups/${id}/create`);

/** A main task whose chain has one step, Revisão. */
const chained = (title: string) =>
  ok('POST', '/tasks', { boardId, projectId, title, followups: [{ typeId: reviewTypeId }] });

async function roundsOf(taskId: string): Promise<number[]> {
  const items = await db
    .select({ round: taskFollowups.round })
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, taskId))
    .orderBy(asc(taskFollowups.round));
  return items.map((item) => item.round);
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  const board = await ok('POST', '/boards', { name: 'Produto' });
  boardId = board.id;
  workingId = board.stages[0].id;
  const stage = async (name: string, isAborted: boolean) =>
    (await ok('POST', `/boards/${boardId}/stages`, { name, timeBehaviour: 'done', isAborted }))
      .id as string;
  abortedId = await stage('Abortada', true);
  doneId = await stage('Entregue', false);
  const [review] = await db
    .insert(taskTypes)
    .values({
      companyId: admin.companyId,
      name: 'Revisão',
      shortName: 'REVISÃO',
      isChainable: true,
    })
    .returning();
  reviewTypeId = review!.id;
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

test('a next task created before the delivery is not asked for again', async () => {
  const main = await chained('Criada antes da entrega');
  await createFollowup(main.chain.followups[0].id);

  const delivered = await move(main.number, doneId);

  expect(delivered.nextFollowup).toBeNull();
  expect(await roundsOf(main.id)).toEqual([1]);
  const roundsStarted = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.entityId, main.id), eq(events.type, 'task.chain_round_started')));
  expect(roundsStarted).toEqual([]);
});

test('nor when the task is delivered in bulk', async () => {
  const main = await chained('Criada antes, entregue em lote');
  await createFollowup(main.chain.followups[0].id);

  const bulk = await ok('POST', '/tasks/bulk', {
    numbers: [main.number],
    action: { kind: 'deliver' },
  });

  expect(bulk.nextFollowups).toEqual([]);
  expect(await roundsOf(main.id)).toEqual([1]);
});

test('a next task created by hand after a reopen serves the delivery that follows', async () => {
  const main = await chained('Criada depois de reabrir');
  await move(main.number, doneId);
  await move(main.number, workingId);
  await createFollowup(main.chain.followups[0].id);

  const again = await move(main.number, doneId);

  expect(again.nextFollowup).toBeNull();
  expect(await roundsOf(main.id)).toEqual([1]);
});

test('once delivered and reopened, the next delivery starts a new round as always', async () => {
  const main = await chained('Entregue, reaberta e entregue');
  await createFollowup(main.chain.followups[0].id);
  await move(main.number, doneId);
  await move(main.number, workingId);

  const again = await move(main.number, doneId);

  expect(again.nextFollowup?.typeName).toBe('Revisão');
  expect(await roundsOf(main.id)).toEqual([1, 2]);
});

test('coming back from an aborted stage is not a second delivery', async () => {
  const main = await chained('Abortada e retomada');
  await createFollowup(main.chain.followups[0].id);
  await move(main.number, abortedId);
  await move(main.number, workingId);

  const delivered = await move(main.number, doneId);

  expect(delivered.nextFollowup).toBeNull();
  expect(await roundsOf(main.id)).toEqual([1]);
});
