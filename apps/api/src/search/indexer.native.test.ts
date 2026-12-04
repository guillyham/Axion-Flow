// Independent native PostgreSQL sessions verify the source fence; no PGlite concurrency claim.
import { afterEach, expect, test } from 'vitest';
import {
  buildTestApp,
  createTestProject,
  seedCompany,
  loginAs,
  type TestApp,
} from '../test/helpers.js';
import { indexTask } from './indexer.js';
import { requestTaskIndex, searchDatabase, type SearchDatabase } from './index-store.js';
import { fakeEmbedder } from './fake-embedder.js';
let t: TestApp;
afterEach(async () => t?.close());
test('a separately committed edit while preparing publication discards stale native text chunks', async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db),
    cookie = await loginAs(t.app, admin);
  const post = async (path: string, payload: object) =>
    (
      await t.app.inject({ method: 'POST', url: `/api/v1${path}`, headers: { cookie }, payload })
    ).json();
  const board = await post('/boards', { name: 'Concurrent indexing' }),
    projectId = await createTestProject(t.db, admin),
    task = await post('/tasks', {
      boardId: board.id,
      projectId,
      title: 'Documento',
      description: 'Antes',
    }),
    db = searchDatabase(t.db);
  await requestTaskIndex(db, task.id, 1);
  let ready!: () => void, resume!: () => void;
  const prepared = new Promise<void>((resolve) => {
      ready = resolve;
    }),
    gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
  const delayed: SearchDatabase = {
    query: db.query,
    async transaction(run) {
      ready();
      await gate;
      return db.transaction(run);
    },
  };
  const indexing = indexTask(delayed, fakeEmbedder(), task.id, false);
  await prepared;
  // This is a schema-level race fixture, committed by a different native pool connection.
  await t.db.$client.query('UPDATE tasks SET description=$2 WHERE id=$1', [task.id, 'Depois']);
  await requestTaskIndex(db, task.id, 2);
  resume();
  expect(await indexing).toBe('stale');
  expect((await db.query('SELECT * FROM task_search_chunks')).rows).toEqual([]);
  expect(await indexTask(db, fakeEmbedder(), task.id, false)).toBe('indexed');
  expect((await db.query('SELECT content FROM task_search_chunks')).rows[0]?.content).toBe(
    'Documento Depois',
  );
});
