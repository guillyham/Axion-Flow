// The worker's pass over the boards whose Tarefas seguintes rules were saved
// (apps/worker/src/chain-rule-updates.ts): each task off its rule is brought in line in a
// transaction of its own, with a short pause between them, so the history they write reaches the
// outbox no faster than it is handed out and everybody else's clicks keep their turn.
import { setTimeout as delay } from 'node:timers/promises';
import { boardChainRuleUpdates, users, type Db } from '@rr/db';
import type { Actor } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { executeCommand } from './bus.js';
import { tasksOffTheirChainRule, updateTaskToChainRule } from './chain-rule-updates.js';
import { systemActor } from './companies.js';
import { userActor } from './users.js';

/** Between two tasks; a board of 2,000 takes under a minute. */
const PAUSE_MS = 10;

type UpdateRequest = typeof boardChainRuleUpdates.$inferSelect;

export type PassOptions = {
  db: Db;
  now: () => Date;
  signal?: AbortSignal;
  pauseMs?: number;
  /** A task that could not be changed; its board is tried again on the next pass. */
  onFailure?: (failure: { boardId: string; taskId: string; error: unknown }) => void;
};

/**
 * Goes once through every board waiting. Returns how many tasks changed, and whether a board is
 * still waiting because a task of it failed.
 */
export async function updateTasksToSavedRules(
  options: PassOptions,
): Promise<{ updated: number; hasFailed: boolean }> {
  const { db, signal } = options;
  const requests = await db
    .select()
    .from(boardChainRuleUpdates)
    .orderBy(asc(boardChainRuleUpdates.requestedAt), asc(boardChainRuleUpdates.boardId));
  let updated = 0;
  let hasFailed = false;
  for (const request of requests) {
    const board = await updateTasksOfBoard(options, request);
    updated += board.updated;
    if (signal?.aborted) return { updated, hasFailed };
    if (board.hasFailed) {
      hasFailed = true;
      continue;
    }
    // Saved again meanwhile: another request id, and the board stays waiting.
    const { boardId, requestId } = request;
    await db
      .delete(boardChainRuleUpdates)
      .where(
        and(
          eq(boardChainRuleUpdates.boardId, boardId),
          eq(boardChainRuleUpdates.requestId, requestId),
        ),
      );
  }
  return { updated, hasFailed };
}

async function updateTasksOfBoard(
  { db, now, signal, pauseMs = PAUSE_MS, onFailure }: PassOptions,
  request: UpdateRequest,
): Promise<{ updated: number; hasFailed: boolean }> {
  const actor = await whoSaved(db, request);
  let updated = 0;
  let hasFailed = false;
  for (const taskId of await tasksOffTheirChainRule(db, request.boardId)) {
    if (signal?.aborted) break;
    try {
      const context = { actor, now: now() };
      const { result } = await executeCommand(db, context, updateTaskToChainRule, { taskId });
      if (result.changed) updated += 1;
    } catch (error) {
      hasFailed = true;
      onFailure?.({ boardId: request.boardId, taskId, error });
    }
    if (pauseMs > 0) await delay(pauseMs);
  }
  return { updated, hasFailed };
}

/** The person who saved the rules: their permission to change them covers the board's tasks. */
async function whoSaved(db: Db, request: UpdateRequest): Promise<Actor> {
  if (request.requestedBy === null) return systemActor(request.companyId);
  const [user] = await db
    .select({ id: users.id, companyId: users.companyId, role: users.role })
    .from(users)
    .where(eq(users.id, request.requestedBy));
  return user ? userActor(user) : systemActor(request.companyId);
}
