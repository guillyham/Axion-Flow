// Outbox work only queues identifiers/revisions. Inference cannot hold up notifications/webhooks:
// the search loop runs the model on a thread of its own (embedding-thread.ts). Recent edits are
// indexed at any hour; the backlog may be kept for quiet hours (backlog-hours.ts).
import { setTimeout as delay } from 'node:timers/promises';
import { companies, type Db } from '@rr/db';
import { asc } from 'drizzle-orm';
import { E5_MODEL, type Embedder } from '@rr/api/src/search/embedding.js';
import { requestTaskIndex, searchDatabase } from '@rr/api/src/search/index-store.js';
import { indexPendingBatch } from '@rr/api/src/search/indexer.js';
import { isBacklogTime, type BacklogHours } from './backlog-hours.js';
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
/** The time zone the backlog hours are read in: the company's (one company per installation). */
async function installationTimeZone(db: Db): Promise<string> {
  const [company] = await db
    .select({ timezone: companies.timezone })
    .from(companies)
    .orderBy(asc(companies.createdAt), asc(companies.id))
    .limit(1);
  return company?.timezone || 'America/Sao_Paulo';
}

export async function runSearchIndex(options: {
  db: Db;
  signal: AbortSignal;
  logger: DispatcherLogger;
  embedder?: Embedder;
  /** When the backlog may run (backlog-hours.ts); recent edits run at any hour. Default: always. */
  backlogHours?: BacklogHours;
  /** The clock, for tests. */
  now?: () => Date;
}): Promise<void> {
  const embedder = options.embedder ?? createLocalThreadEmbedder(E5_MODEL),
    store = searchDatabase(options.db),
    backlogHours = options.backlogHours ?? { kind: 'always' },
    now = options.now ?? (() => new Date());
  let timeZone: string | undefined;
  let backlogWasAllowed: boolean | undefined;
  try {
    while (!options.signal.aborted) {
      try {
        timeZone ??= await installationTimeZone(options.db);
        const backlog = isBacklogTime(now(), backlogHours, timeZone);
        if (backlog !== backlogWasAllowed) {
          options.logger.info(backlog ? 'search backlog running' : 'search backlog waiting', {
            timeZone,
          });
          backlogWasAllowed = backlog;
        }
        const count = await indexPendingBatch(store, embedder, {
          backlog,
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
