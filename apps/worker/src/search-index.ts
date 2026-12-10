// Outbox work only queues identifiers/revisions. Inference cannot hold up notifications/webhooks:
// the search loop runs the model on a thread of its own (embedding-thread.ts).
import { setTimeout as delay } from 'node:timers/promises';
import type { Db } from '@rr/db';
import { E5_MODEL, type Embedder } from '@rr/api/src/search/embedding.js';
import { requestTaskIndex, searchDatabase } from '@rr/api/src/search/index-store.js';
import { indexPendingBatch } from '@rr/api/src/search/indexer.js';
import { createLocalThreadEmbedder } from './embedding-thread.js';
import type { EventHandler, DispatcherLogger } from './outbox.js';
// People's comments are searched too (index-batch.ts), so their changes queue the task again.
const COMMENT_EVENTS = ['comment.created', 'comment.imported', 'comment.edited', 'comment.deleted'];

function commentTaskId(payload: unknown): string | null {
  const fields = payload as { taskId?: unknown; after?: { taskId?: unknown } };
  const taskId = fields.taskId ?? fields.after?.taskId;
  return typeof taskId === 'string' ? taskId : null;
}

export function createSearchIndexHandler({ db }: { db: Db }): EventHandler {
  const store = searchDatabase(db);
  return {
    name: 'task-search',
    async handle(event) {
      if (COMMENT_EVENTS.includes(event.type)) {
        // A comment event's entity is the comment; its task is in the payload.
        const taskId = commentTaskId(event.payload);
        if (taskId) await requestTaskIndex(store, taskId, event.seq);
        return;
      }
      if (!['task.created', 'task.updated', 'task.imported', 'task.deleted'].includes(event.type))
        return;
      if (event.type === 'task.updated') {
        const payload = event.payload as { after?: Record<string, unknown> };
        if (!payload.after || !('title' in payload.after || 'description' in payload.after)) return;
      }
      if (event.type === 'task.deleted') {
        // FK CASCADE has already removed chunks/state in the command transaction.
        return;
      }
      await requestTaskIndex(store, event.entityId, event.seq);
    },
  };
}
export async function runSearchIndex(options: {
  db: Db;
  signal: AbortSignal;
  logger: DispatcherLogger;
  embedder?: Embedder;
}): Promise<void> {
  const embedder = options.embedder ?? createLocalThreadEmbedder(E5_MODEL),
    store = searchDatabase(options.db);
  try {
    while (!options.signal.aborted) {
      try {
        const count = await indexPendingBatch(store, embedder, {
          onError: () => options.logger.error('search indexing failed; retry scheduled'),
        });
        if (count) continue;
      } catch {
        options.logger.error('search index unavailable; retrying');
      }
      await delay(1000, undefined, { signal: options.signal }).catch(() => {});
    }
  } finally {
    await embedder.close?.();
  }
}
