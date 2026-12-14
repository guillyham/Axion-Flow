// Bug 2026-12-14 (owner): the tasks a chain generates were to be named "[REVISÃO] <number> -
// <title>" and "[TESTE] <number> - <title>", as in Runrun.it. Imported types have no Sigla, so the
// tag was the type's whole name ("[TESTAR FUNCIONALIDADE - MÉDIO] …"). A type without a Sigla now
// takes its tag from its kind of work (Configurações › Tipos › Tipo de trabalho).
import { taskTypes, type Db } from '@rr/db';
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
let doneId: string;
let projectId: string;
let reviewTypeId: string;
let testTypeId: string;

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

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  boardId = (await ok('POST', '/boards', { name: 'Produto' })).id;
  doneId = (
    await ok('POST', `/boards/${boardId}/stages`, { name: 'Entregue', timeBehaviour: 'done' })
  ).id;
  // As the Runrun.it import leaves them: no Sigla; the kind of work set afterwards.
  const [review, test] = await db
    .insert(taskTypes)
    .values([
      {
        companyId: admin.companyId,
        name: 'Revisar o código',
        shortName: null,
        isChainable: true,
        workKind: 'review',
      },
      {
        companyId: admin.companyId,
        name: 'Testar funcionalidade - médio',
        shortName: null,
        isChainable: true,
        workKind: 'test',
      },
    ])
    .returning();
  reviewTypeId = review!.id;
  testTypeId = test!.id;
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

test('the steps of a chain are offered and created as [REVISÃO] and [TESTE]', async () => {
  const main = await ok('POST', '/tasks', {
    boardId,
    projectId,
    title: 'Cadastro de descontos',
    followups: [{ typeId: reviewTypeId }, { typeId: testTypeId }],
  });

  const moved = await ok('POST', `/tasks/${main.number}/move`, { stageId: doneId });
  expect(moved.nextFollowup.title).toBe(`[REVISÃO] ${main.number} - Cadastro de descontos`);
  const review = await ok('POST', `/followups/${main.chain.followups[0].id}/create`);
  expect(review.title).toBe(`[REVISÃO] ${main.number} - Cadastro de descontos`);

  await ok('POST', `/tasks/${review.number}/move`, { stageId: doneId });
  const test = await ok('POST', `/followups/${main.chain.followups[1].id}/create`);
  expect(test.title).toBe(`[TESTE] ${main.number} - Cadastro de descontos`);
});

test('the board’s chain rules name each step’s kind of work, for the form’s generated title', async () => {
  const devType = (await ok('POST', '/task-types', { name: 'Desenvolver' })).id;
  const res = await app.inject({
    method: 'PUT',
    url: `/api/v1/boards/${boardId}/chain-rules`,
    headers: { cookie },
    payload: {
      rules: [
        { triggerTypeId: devType, followups: [{ typeId: reviewTypeId }, { typeId: testTypeId }] },
      ],
    },
  });
  expect(res.statusCode, res.body).toBeLessThan(300);

  const rules = await ok('GET', `/boards/${boardId}/chain-rules`);
  const steps = rules.items.find((rule: any) => rule.triggerTypeId === devType).followups;
  expect(steps.map((step: any) => step.workKind)).toEqual(['review', 'test']);
});
