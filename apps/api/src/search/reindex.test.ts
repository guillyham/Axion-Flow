// Checkpoint commits survive interruption; later saves use the independent outbox queue.
// Regression (2026-12-13): this used to interrupt the text-only version and then read whichever
// checkpoint came first; with pgvector the reindex builds the embedder's version, so it read the
// interrupted text checkpoint. The test now resumes the version the reindex builds.
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  buildTestApp,
  createTestProject,
  seedCompany,
  loginAs,
  type TestApp,
} from '../test/helpers.js';
import { enqueueReindex, reindex, reindexVersion } from './reindex.js';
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
  const embedder = fakeEmbedder();
  const version = await reindexVersion(db, embedder);
  const checkpoint = async () =>
    (
      await db.query('SELECT processed,completed FROM task_search_reindex WHERE index_version=$1', [
        version,
      ])
    ).rows[0];
  await expect(
    enqueueReindex(db, version, {
      batchSize: 2,
      onProgress: () => {
        throw new Error('interrupted');
      },
    }),
  ).rejects.toThrow('interrupted');
  expect(await checkpoint()).toEqual({ processed: 2, completed: false });
  await reindex(db, embedder, { batchSize: 2 });
  expect(
    (await db.query('SELECT count(*)::integer AS count FROM task_search_chunks')).rows[0],
  ).toEqual({ count: 5 });
  await db.query('DELETE FROM task_search_chunks');
  await reindex(db, embedder, { restart: true, batchSize: 2 });
  expect(
    (await db.query('SELECT count(*)::integer AS count FROM task_search_chunks')).rows[0],
  ).toEqual({ count: 5 });
  expect(await checkpoint()).toEqual({ processed: 5, completed: true });
});
