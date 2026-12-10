// The ordered outbox queues only search-relevant revisions; deletion is immediately FK-backed.
import { events } from '@rr/db';
import { eq } from 'drizzle-orm';
import type { StoredEvent } from '@rr/shared';
import {
  buildTestApp,
  createTestProject,
  seedCompany,
  loginAs,
  type TestApp,
} from '@rr/api/src/test/helpers.js';
import { searchDatabase } from '@rr/api/src/search/index-store.js';
import { indexPendingBatch } from '@rr/api/src/search/indexer.js';
import { fakeEmbedder } from '@rr/api/src/search/fake-embedder.js';
import { afterEach, expect, test } from 'vitest';
import { parseBacklogHours } from './backlog-hours.js';
import { createSearchIndexHandler, runSearchIndex } from './search-index.js';
let t: TestApp;
afterEach(async () => t?.close());
test('replays queue one task, stage fields stay out, and deleted work cannot be resurrected', async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db),
    cookie = await loginAs(t.app, admin);
  const write = async (path: string, payload: object) =>
    (
      await t.app.inject({ method: 'POST', url: `/api/v1${path}`, headers: { cookie }, payload })
    ).json();
  const board = await write('/boards', { name: 'Outbox search' }),
    projectId = await createTestProject(t.db, admin),
    task = await write('/tasks', {
      boardId: board.id,
      projectId,
      title: 'Documento',
      description: 'Visível',
    });
  const [created] = await t.db.select().from(events).where(eq(events.entityId, task.id));
  const event = created as StoredEvent,
    handler = createSearchIndexHandler({ db: t.db }),
    store = searchDatabase(t.db);
  await handler.handle(event);
  await handler.handle(event);
  await handler.handle({
    ...event,
    type: 'task.updated',
    seq: event.seq + 2,
    payload: { after: { isUrgent: true } },
  });
  expect((await store.query('SELECT requested_seq FROM task_search_state')).rows).toEqual([
    { requested_seq: event.seq },
  ]);
  await handler.handle({
    ...event,
    type: 'task.updated',
    seq: event.seq + 3,
    payload: { after: { description: 'new' } },
  });
  expect(
    (await store.query('SELECT requested_seq FROM task_search_state')).rows[0]?.requested_seq,
  ).toBe(event.seq + 3);
  await indexPendingBatch(store, fakeEmbedder());
  expect((await store.query('SELECT content FROM task_search_chunks')).rows[0]?.content).toBe(
    'Documento Visível',
  );
  const deleted = await t.app.inject({
    method: 'DELETE',
    url: `/api/v1/tasks/${task.number}`,
    headers: { cookie },
  });
  expect(deleted.statusCode).toBeLessThan(300);
  await handler.handle(event);
  expect((await store.query('SELECT * FROM task_search_chunks')).rows).toEqual([]);
  expect((await store.query('SELECT * FROM task_search_state')).rows).toEqual([]);
});

test('creating, editing or deleting a comment queues its task for reindexing', async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db),
    cookie = await loginAs(t.app, admin);
  const board = (
      await t.app.inject({
        method: 'POST',
        url: '/api/v1/boards',
        headers: { cookie },
        payload: { name: 'Comentários' },
      })
    ).json(),
    task = (
      await t.app.inject({
        method: 'POST',
        url: '/api/v1/tasks',
        headers: { cookie },
        payload: {
          boardId: board.id,
          projectId: await createTestProject(t.db, admin),
          title: 'Documento',
        },
      })
    ).json();
  const handler = createSearchIndexHandler({ db: t.db }),
    store = searchDatabase(t.db);
  const commentEvent = (type: string, seq: number, payload: object) =>
    ({
      seq,
      type,
      entityType: 'comment',
      entityId: '01COMMENT0000000000000000A',
      payload,
    }) as unknown as StoredEvent;
  await handler.handle(commentEvent('comment.created', 100, { after: { taskId: task.id } }));
  await handler.handle(commentEvent('comment.edited', 101, { taskId: task.id, after: {} }));
  await handler.handle(commentEvent('comment.deleted', 102, { taskId: task.id }));
  expect((await store.query('SELECT task_id,requested_seq FROM task_search_state')).rows).toEqual([
    { task_id: task.id, requested_seq: 102 },
  ]);
});

test('outside the backlog hours the loop indexes fresh edits and leaves the backlog waiting', async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db),
    cookie = await loginAs(t.app, admin);
  const write = async (path: string, payload: object) =>
    (
      await t.app.inject({ method: 'POST', url: `/api/v1${path}`, headers: { cookie }, payload })
    ).json();
  const board = await write('/boards', { name: 'Quiet hours' }),
    projectId = await createTestProject(t.db, admin);
  const store = searchDatabase(t.db),
    handler = createSearchIndexHandler({ db: t.db });
  const queue = async (title: string) => {
    const task = await write('/tasks', { boardId: board.id, projectId, title });
    const [created] = await t.db.select().from(events).where(eq(events.entityId, task.id));
    await handler.handle(created as StoredEvent);
    return task.id as string;
  };
  const backlogTask = await queue('Importada ontem');
  await store.query(
    `UPDATE task_search_state SET requested_at=now()-interval '1 day' WHERE task_id=$1`,
    [backlogTask],
  );
  const editedTask = await queue('Editada agora');
  const indexed = async () =>
    (
      await store.query<{ task_id: string }>(
        'SELECT task_id FROM task_search_state WHERE indexed_seq>=requested_seq',
      )
    ).rows.map((row) => row.task_id.trimEnd());

  const stop = new AbortController();
  const loop = runSearchIndex({
    db: t.db,
    signal: stop.signal,
    logger: { info() {}, warn() {}, error() {} },
    embedder: fakeEmbedder(),
    backlogHours: parseBacklogHours('18:00-07:00'),
    // A Thursday, 10:00 in São Paulo (the seeded company's time zone).
    now: () => new Date('2026-12-10T13:00:00Z'),
  });
  await expect.poll(indexed, { timeout: 10_000 }).toEqual([editedTask]);
  stop.abort();
  await loop;
  // Both were waiting in the same pass, so the backlog task was held back on purpose.
  expect(await indexed()).toEqual([editedTask]);
});
