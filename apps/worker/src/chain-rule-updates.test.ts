// The worker's loop that brings a board's tasks in line with its saved Tarefas seguintes rules: it
// notices a save by itself, and a failing board does not stop it.
import { boardChainRuleUpdates } from '@rr/db';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '@rr/api/src/test/helpers.js';
import { runChainRuleUpdates } from './chain-rule-updates.js';

let t: TestApp;
let cookie: string;
let projectId: string;

async function request(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) {
  const res = await t.app.inject({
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
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
  projectId = await createTestProject(t.db, admin);
});

afterAll(async () => {
  await t?.close();
});

/** Runs the loop until `isDone`, with what it logged. */
async function runUntil(isDone: (logged: string[]) => Promise<boolean>, db = t.db) {
  const stop = new AbortController();
  const logged: string[] = [];
  const log = (message: string) => void logged.push(message);
  const loop = runChainRuleUpdates({
    db,
    signal: stop.signal,
    logger: { info: log, warn: log, error: log },
    now: t.clock.now,
    pollMs: 10,
    retryMs: 10,
  });
  try {
    await expect.poll(() => isDone(logged), { timeout: 10_000 }).toBe(true);
  } finally {
    stop.abort();
    await loop;
  }
  return logged;
}

test('a saved rule reaches the board’s tasks, and nothing is left waiting', async () => {
  const web = await request('POST', '/task-types', { name: 'Implementação Web' });
  const review = await request('POST', '/task-types', { name: 'Revisar o código' });
  const board = await request('POST', '/boards', { name: 'Sprint 161' });
  const task = await request('POST', '/tasks', {
    boardId: board.id,
    projectId,
    title: 'Antes da regra',
    typeId: web.id,
  });
  await request('PUT', `/boards/${board.id}/chain-rules`, {
    rules: [{ triggerTypeId: web.id, followups: [{ typeId: review.id }] }],
  });

  await runUntil(async () => (await t.db.select().from(boardChainRuleUpdates)).length === 0);

  const { chain } = await request('GET', `/tasks/${task.number}`);
  expect(chain.followups.map((step: { typeId: string }) => step.typeId)).toEqual([review.id]);
});

test('a database that does not answer is logged and tried again', async () => {
  let tries = 0;
  const failing = new Proxy(t.db, {
    get(target, key, receiver) {
      if (key !== 'select') return Reflect.get(target, key, receiver);
      tries += 1;
      throw new Error('database gone');
    },
  });

  const logged = await runUntil(async () => tries >= 2, failing);

  expect(logged[0]).toBe('chain rule updates unavailable; retrying');
});
