// Checkpoint commits survive interruption; later saves use the independent outbox queue.
import { TEXT_INDEX_VERSION } from './embedding.js';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  buildTestApp,
  createTestProject,
  seedCompany,
  loginAs,
  type TestApp,
} from '../test/helpers.js';
import { enqueueReindex, reindex } from './reindex.js';
import { searchDatabase } from './index-store.js';
import { fakeEmbedder } from './fake-embedder.js';
let t: TestApp;
beforeEach(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db),
    cookie = await loginAs(t.app, admin);
  const request = async (path: string, payload: object) =>
    (
      await t.app.inject({ method: 'POST', url: `/api/v1${path}`, headers: { cookie }, payload })
    ).json();
  const board = await request('/boards', { name: 'Reindex' });
  const projectId = await createTestProject(t.db, admin);
  for (let i = 0; i < 5; i++)
    await request('/tasks', {
      boardId: board.id,
      projectId,
      title: `Tarefa ${i}`,
      description: 'Informação sintética',
    });
});
afterEach(async () => t.close());
test('resumes a committed batch, does not duplicate chunks and supports explicit restart', async () => {
  const db = searchDatabase(t.db);
  await expect(
    enqueueReindex(db, TEXT_INDEX_VERSION, {
      batchSize: 2,
      onProgress: () => {
        throw new Error('interrupted');
      },
    }),
  ).rejects.toThrow('interrupted');
  expect((await db.query('SELECT processed,completed FROM task_search_reindex')).rows[0]).toEqual({
    processed: 2,
    completed: false,
  });
  await reindex(db, fakeEmbedder(), { batchSize: 2 });
  expect(
    (await db.query('SELECT count(*)::integer AS count FROM task_search_chunks')).rows[0],
  ).toEqual({ count: 5 });
  await db.query('DELETE FROM task_search_chunks');
  await reindex(db, fakeEmbedder(), { restart: true, batchSize: 2 });
  expect(
    (await db.query('SELECT count(*)::integer AS count FROM task_search_chunks')).rows[0],
  ).toEqual({ count: 5 });
  expect((await db.query('SELECT processed,completed FROM task_search_reindex')).rows[0]).toEqual({
    processed: 5,
    completed: true,
  });
});
