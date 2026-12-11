// Load: a Tarefas seguintes rule saved on a board with 2,000 open tasks reaches all of them
// (chain-rule-updates.ts) and slows nobody: the save answers at once, the worker's pass goes task by
// task in the background, and a task's own reads and edits keep answering while it runs. The real
// dispatcher runs beside it, as in the worker: the pass must not fill the outbox faster than it is
// handed out, or other people's notifications would wait behind it. The test prints what it measured.
import { updateTasksToSavedRules } from '@rr/api/src/commands/chain-rule-update-pass.js';
import { FileStore } from '@rr/api/src/files/store.js';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '@rr/api/src/test/helpers.js';
import { events, taskTypes, tasks, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { newId, positionBetween } from '@rr/shared';
import { isNull } from 'drizzle-orm';
import { createHandlers } from './handlers.js';
import { runDispatcher } from './outbox.js';

const TASKS = 2_000;

// Budgets, in milliseconds, well above what a developer machine measures, so a busy one passes.
/** Salvar, with the count of the tasks it changes. */
const SAVE_MS = 1_000;
/** Somebody else's request while the pass runs: the median, and the slowest of them. */
const OTHER_MEDIAN_MS = 250;
const OTHER_SLOWEST_MS = 2_000;
/** Events waiting in the outbox at any moment: a few seconds of the dispatcher's work. */
const MOST_WAITING = 300;
/** The whole board in line, the pauses between tasks included. */
const PASS_MS = 180_000;
/** A pass over a board already in line. */
const IDLE_PASS_MS = 1_000;

const files = useTempDir('chain-rule-updates-load', { per: 'file' });
const quiet = { info: () => {}, warn: () => {}, error: () => {} };

let t: TestApp;
let app: TestApp['app'];
let db: Db;
let cookie: string;
let boardId: string;
const types = { web: '', review: '', test: '' };
let firstNumber = 0;

async function request(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object) {
  const startedAt = performance.now();
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return { body: res.json(), ms: performance.now() - startedAt };
}

const saveRule = (stepTypeIds: string[]) =>
  request('PUT', `/boards/${boardId}/chain-rules`, {
    rules: [{ triggerTypeId: types.web, followups: stepTypeIds.map((typeId) => ({ typeId })) }],
  });

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  const projectId = await createTestProject(db, admin);
  for (const [key, name] of [
    ['web', 'Implementação Web'],
    ['review', 'Revisar o código'],
    ['test', 'Testar funcionalidade'],
  ] as const) {
    types[key] = newId();
    await db.insert(taskTypes).values({ id: types[key], companyId: admin.companyId, name });
  }
  boardId = (await request('POST', '/boards', { name: 'Sprint 161' })).body.id;
  const board = (await request('GET', `/boards/${boardId}`)).body;
  let position: string | null = null;
  const rows = Array.from({ length: TASKS }, (_, index) => {
    position = positionBetween(position, null);
    return {
      id: newId(),
      companyId: admin.companyId,
      number: 10_000 + index,
      title: `Tarefa ${index}`,
      boardId,
      stageId: board.stages[0].id,
      position,
      projectId,
      typeId: types.web,
      createdBy: admin.id,
    };
  });
  firstNumber = rows[0]!.number;
  for (let from = 0; from < rows.length; from += 500)
    await db.insert(tasks).values(rows.slice(from, from + 500));
}, 120_000);

afterAll(async () => {
  await t?.close();
});

test('a rule reaches 2,000 tasks without slowing the others down', async () => {
  const stop = new AbortController();
  const handlers = createHandlers({ db, logger: quiet, files: new FileStore(files.path) });
  const dispatching = runDispatcher({ db, handlers, signal: stop.signal, logger: quiet });
  const waiting = () => db.$count(events, isNull(events.dispatchedAt));
  await expect.poll(waiting, { timeout: 30_000 }).toBe(0);

  const saved = await saveRule([types.review, types.test]);
  expect(saved.body.tasksToUpdate).toBe(TASKS);

  const startedAt = performance.now();
  let isRunning = true;
  const pass = updateTasksToSavedRules({ db, now: () => new Date() }).finally(() => {
    isRunning = false;
  });
  const others: number[] = [];
  let mostWaiting = 0;
  while (isRunning) {
    const number = firstNumber + (others.length % TASKS);
    const each =
      others.length % 2 === 0
        ? await request('GET', `/tasks/${number}`)
        : await request('PATCH', `/tasks/${number}`, { title: `Mudada ${others.length}` });
    others.push(each.ms);
    mostWaiting = Math.max(mostWaiting, await waiting());
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const { updated } = await pass;
  const passMs = performance.now() - startedAt;

  stop.abort();
  await dispatching;

  const idleAt = performance.now();
  await saveRule([types.review, types.test]);
  const again = await updateTasksToSavedRules({ db, now: () => new Date() });
  const idleMs = performance.now() - idleAt;

  others.sort((a, b) => a - b);
  const median = others[Math.floor(others.length / 2)]!;
  const slowest = others.at(-1)!;
  process.stdout.write(
    `save ${saved.ms.toFixed(0)} ms; pass ${(passMs / 1000).toFixed(1)} s for ${updated} tasks; ` +
      `others (${others.length}) median ${median.toFixed(0)} ms, slowest ${slowest.toFixed(0)} ms; ` +
      `most events waiting ${mostWaiting}; ` +
      `again ${idleMs.toFixed(0)} ms\n`,
  );
  expect(updated).toBe(TASKS);
  expect(again.updated).toBe(0);
  expect(saved.ms).toBeLessThan(SAVE_MS);
  expect(passMs).toBeLessThan(PASS_MS);
  expect(median).toBeLessThan(OTHER_MEDIAN_MS);
  expect(slowest).toBeLessThan(OTHER_SLOWEST_MS);
  expect(mostWaiting).toBeLessThan(MOST_WAITING);
  expect(idleMs).toBeLessThan(IDLE_PASS_MS);
}, 240_000);
