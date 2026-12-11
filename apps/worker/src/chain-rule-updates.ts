// After a board's Tarefas seguintes rules are saved, its existing tasks follow them (owner,
// 2026-12-11; @rr/api chain-rule-updates.ts). A loop of its own, beside the outbox: a board of
// thousands of tasks cannot hold up notifications, rules or webhooks. What is waiting is in the
// database, so a worker stopped halfway finishes after it starts again.
import { setTimeout as delay } from 'node:timers/promises';
import { updateTasksToSavedRules } from '@rr/api/src/commands/chain-rule-update-pass.js';
import { errorLogSerializer } from '@rr/api/src/http/log.js';
import type { Db } from '@rr/db';
import type { DispatcherLogger } from './outbox.js';

/** How soon a saved rule is noticed. */
const POLL_MS = 1000;
/** Before trying again a board where a task failed, so a lasting problem does not fill the log. */
const RETRY_MS = 60_000;

export async function runChainRuleUpdates(options: {
  db: Db;
  signal: AbortSignal;
  logger: DispatcherLogger;
  now?: () => Date;
  pollMs?: number;
  retryMs?: number;
}): Promise<void> {
  const { db, signal, logger, pollMs = POLL_MS, retryMs = RETRY_MS } = options;
  const now = options.now ?? (() => new Date());
  while (!signal.aborted) {
    let pauseMs = pollMs;
    try {
      const { updated, hasFailed } = await updateTasksToSavedRules({
        db,
        now,
        signal,
        onFailure: ({ boardId, taskId, error }) =>
          logger.error('a task could not follow its chain rule; trying again later', {
            boardId,
            taskId,
            err: errorLogSerializer(error as Error),
          }),
      });
      if (updated > 0) logger.info('tasks follow their saved chain rules', { updated });
      if (hasFailed) pauseMs = retryMs;
    } catch (error) {
      logger.error('chain rule updates unavailable; retrying', {
        err: errorLogSerializer(error as Error),
      });
      pauseMs = retryMs;
    }
    await delay(pauseMs, undefined, { signal }).catch(() => {});
  }
}
