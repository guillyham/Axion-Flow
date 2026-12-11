// The questions program next to the API, as in production: the API passes GET /ask on to it.
import { createDb, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { fakeEmbedder } from '../search/fake-embedder.js';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  testConfig,
  type TestApp,
} from '../test/helpers.js';
import { buildQuestionsApp } from './questions-app.js';
import { createQuestionDb } from './question-db.js';
import { createRemoteEmbedder } from './remote-embedder.js';

let database: Awaited<ReturnType<typeof createTestDb>>;
let questionDb: Db;
let questions: FastifyInstance;
let questionsUrl: string;
/** An API that answers questions itself, as on a developer's machine. */
let alone: TestApp;
/** An API that passes them on, as in production. */
let passingOn: TestApp;
let cookie: string;

beforeAll(async () => {
  database = await createTestDb();
  questionDb = createQuestionDb(database.url);
  questions = await buildQuestionsApp({
    db: createDb(database.url),
    questionDb,
    config: testConfig,
    embedder: fakeEmbedder(),
  });
  questionsUrl = await questions.listen({ port: 0, host: '127.0.0.1' });
  alone = await buildTestApp({ db: database.db });
  passingOn = await buildTestApp({ db: database.db, questionsUrl });

  const { admin } = await seedCompany(database.db);
  const projectId = await createTestProject(database.db, admin);
  cookie = await loginAs(alone.app, admin);
  const post = (url: string, payload: object) =>
    alone.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { cookie }, payload });
  const board = (await post('/boards', { name: 'Financeiro' })).json();
  await post('/tasks', {
    boardId: board.id,
    projectId,
    title: 'Conciliar boleto do convênio',
    description: '<p>O boleto do convênio deve ser conferido antes do fechamento do mês.</p>',
  });
});

afterAll(async () => {
  await passingOn.close();
  await alone.close();
  await questions.close();
  await questionDb.$client.end();
  await database.drop();
});

const ask = (t: TestApp, headers: Record<string, string> = { cookie }, q = 'o que é o boleto?') =>
  t.app.inject({ method: 'GET', url: `/api/v1/ask?${new URLSearchParams({ q })}`, headers });

test('a question passed on gets the answer the API itself would give', async () => {
  const own = await ask(alone);
  const passed = await ask(passingOn);
  expect(passed.statusCode, passed.body).toBe(200);
  expect(passed.json()).toEqual(own.json());
  expect(passed.json().matchCount).toBe(1);
  expect(passed.headers['cache-control']).toBe('no-store');
});

test('without a login the API refuses before asking anyone', async () => {
  expect((await ask(passingOn, {})).statusCode).toBe(401);
});

test('the questions program checks the login itself', async () => {
  const direct = await fetch(`${questionsUrl}/api/v1/ask?q=boleto`);
  expect(direct.status).toBe(401);
});

test('a bad question is refused the same way', async () => {
  const refused = await ask(passingOn, { cookie }, '');
  expect(refused.statusCode).toBe(400);
  expect(refused.json().error.code).toBe('validation');
});

test('with the questions program down, only questions fail, and say so', async () => {
  const t = await buildTestApp({ db: database.db, questionsUrl: 'http://127.0.0.1:1' });
  try {
    const refused = await ask(t);
    expect(refused.statusCode).toBe(503);
    expect(refused.json().error.code).toBe('questions_unavailable');
    const boards = await t.app.inject({
      method: 'GET',
      url: '/api/v1/boards',
      headers: { cookie },
    });
    expect(boards.statusCode).toBe(200);
  } finally {
    await t.close();
  }
});

test('a question has one database connection, which gives up on a search that takes too long', async () => {
  expect(questionDb.$client.options.max).toBe(1);
  const { rows } = await questionDb.$client.query('show statement_timeout');
  expect(rows).toEqual([{ statement_timeout: '10s' }]);
});

// Owner, 2026-12-11: "a user asking questions CANNOT impact the other users experience".
test('while a question is stuck on a slow search, boards and saves answer as always', async () => {
  const order: string[] = [];
  const slowSearch = questionDb.$client.query('select pg_sleep(1.5)');
  const questionsAsked = [1, 2, 3].map(() => ask(passingOn).then(() => order.push('answer')));

  const boards = await passingOn.app.inject({
    method: 'GET',
    url: '/api/v1/boards',
    headers: { cookie },
  });
  const save = await passingOn.app.inject({
    method: 'POST',
    url: '/api/v1/boards',
    headers: { cookie },
    payload: { name: 'Criado durante as perguntas' },
  });
  order.push('board and save');

  expect([boards.statusCode, save.statusCode]).toEqual([200, 201]);
  await Promise.all([slowSearch, ...questionsAsked]);
  expect(order).toEqual(['board and save', 'answer', 'answer', 'answer']);
});

test('a question can never change anything, nor hold what a save needs', async () => {
  await expect(questionDb.$client.query('delete from sessions')).rejects.toThrow(/read-only/);
});

test('the search box gets the meaning of its words from the questions program', async () => {
  const [expected] = await fakeEmbedder().embed(['boleto do convênio'], 'query');
  const remote = createRemoteEmbedder(questionsUrl);
  expect(await remote.embed(['boleto do convênio'], 'query')).toEqual([expected]);
});

test('the search box does not wait for a questions program that is down', async () => {
  const remote = createRemoteEmbedder('http://127.0.0.1:1');
  await expect(remote.embed(['boleto'], 'query')).rejects.toThrow();
});
