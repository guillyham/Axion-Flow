// Regression (owner report 2026-12-14): asking the history assistant for `RT NF-e - XML (Ajuste)`,
// the exact title of a task, listed 881 tasks and never that one. A comment on another task even
// cited its number. The question searched "NF-e" as "nfe", a word the title does not have, so the
// task was never a candidate; only the newest tasks of each single word were. A task whose whole
// title the question quotes now comes first.
import { searchDatabase } from '../search/index-store.js';
import { indexPendingBatch } from '../search/indexer.js';
import { enqueueReindex } from '../search/reindex.js';
import { fakeEmbedder } from '../search/fake-embedder.js';
import { TEXT_INDEX_VERSION } from '../search/embedding.js';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';
import { afterAll, beforeAll, expect, test } from 'vitest';

let t: TestApp;
let cookie: string;
let projectId: string;
let boardId: string;
type Task = { id: string; number: number };
let exactTitle: Task;
let citingComment: Task;
let longerTitle: Task;

/** More than the 20 hits each single-word search keeps, so the newest cannot carry the task. */
const NEWER_TASKS_WITH_THE_WORDS = 25;

async function post(path: string, payload: object): Promise<Task> {
  const response = await t.app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie },
    payload,
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}

const newTask = (title: string, description = '') =>
  post('/tasks', { boardId, projectId, title, description });

async function askedNumbers(question: string): Promise<number[]> {
  const response = await t.app.inject({
    method: 'GET',
    url: `/api/v1/ask?${new URLSearchParams({ q: question })}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json().matches.map((match: { task: Task }) => match.task.number);
}

beforeAll(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  projectId = await createTestProject(t.db, admin);
  cookie = await loginAs(t.app, admin);
  boardId = (await post('/boards', { name: 'Fiscal' })).id;

  exactTitle = await newTask(
    'RT NF-e - XML (Ajuste)',
    '<p>Esta tarefa irá tratar a alteração do XML da NF-e.</p>',
  );
  t.clock.advance(60_000);
  for (let index = 1; index <= NEWER_TASKS_WITH_THE_WORDS; index++) {
    await newTask(`Ajuste do XML da NF-e para o RT, lote ${index}`);
  }
  longerTitle = await newTask('[ESPECIFICAR] RT NF-e - XML (Ajuste)');
  citingComment = await newTask('[ESPECIFICAR] RT NF-e [LOGA]');
  await post(`/tasks/${citingComment.number}/comments`, {
    body: `<p>- TESTE: 00:30 ${exactTitle.number} RT NF-e - XML ajuste</p>`,
  });
  const store = searchDatabase(t.db);
  await enqueueReindex(store, TEXT_INDEX_VERSION);
  while (await indexPendingBatch(store, fakeEmbedder())) {}
});

afterAll(async () => {
  await t?.close();
});

test('asking for a title exactly lists that task first, above tasks that only share its words', async () => {
  const found = await askedNumbers('RT NF-e - XML (Ajuste)');
  expect(found[0]).toBe(exactTitle.number);
  expect(found.indexOf(longerTitle.number)).toBeGreaterThan(0);
});

test('a comment citing the task number does not outrank the task itself', async () => {
  const found = await askedNumbers('RT NF-e - XML (Ajuste)');
  expect(found).toContain(exactTitle.number);
  expect(found.indexOf(citingComment.number)).not.toBe(0);
});

test('a question that quotes the whole title inside it lists that task first', async () => {
  const found = await askedNumbers('o que foi feito na RT NF-e - XML (Ajuste)?');
  expect(found[0]).toBe(exactTitle.number);
});
