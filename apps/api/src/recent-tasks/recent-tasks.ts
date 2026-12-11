// Tarefas recentes (owner request 2026-12-11): each person's last opened tasks, for the clock in the
// top bar. Recording an opening, reading the list and emptying it.
//
// Not commands, and no `events` rows: which tasks a person looked at is bookkeeping about that one
// person, like the error registry (errors/record-error.ts) or the outbox's dispatch times, not a
// change to the tasks. Opening tasks is among the most frequent things people do, and a permanent
// history row per opening would fill `events` with nothing about the task and send live updates
// nobody needs. So nothing here is in a task's Registro, the activity log or a report view.
//
// Recording must never slow down or fail the opening of a task: the web app sends it after the
// task shows and ignores the answer, and a failure here is logged and swallowed.
import { boards, boardStages, recentTasks, tasks, taskTypes, visibleTasks, type Db } from '@rr/db';
import { RECENT_TASKS_KEPT, type Actor, type RecentTaskResponse } from '@rr/shared';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';

/** The person behind the actor, or null for bots' tokens, service tokens and our own code. */
function personOf(actor: Actor): string | null {
  if (actor.kind !== 'user' || actor.userId === null || actor.role === null) return null;
  return actor.userId;
}

/**
 * What became of an opening: `'recorded'`; `'not_found'` for a task the person cannot see or a
 * number that names no task (told apart by nothing); `'failed'` when the database refused, which is
 * logged and otherwise ignored, so the opening never fails.
 */
export type RecordOutcome = 'recorded' | 'not_found' | 'failed';

/**
 * Records that the person opened task `number` at `now`: it goes to the top of their list, and the
 * oldest beyond `RECENT_TASKS_KEPT` drop off. Never throws.
 */
export async function recordTaskOpened(
  db: Db,
  actor: Actor,
  number: number,
  now: Date,
  log: FastifyBaseLogger,
): Promise<RecordOutcome> {
  const userId = personOf(actor);
  if (userId === null) return 'not_found';
  try {
    return await db.transaction(async (tx) => {
      const opened = tx
        .select({
          userId: sql<string>`${userId}`.as('user_id'),
          taskId: tasks.id,
          openedAt: sql<Date>`${now}`.as('opened_at'),
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.companyId, actor.companyId),
            eq(tasks.number, number),
            visibleTasks(tx, actor),
          ),
        );
      const recorded = await tx
        .insert(recentTasks)
        .select(opened)
        .onConflictDoUpdate({
          target: [recentTasks.userId, recentTasks.taskId],
          // Two openings that arrive out of order keep the later time.
          set: { openedAt: sql`greatest(${recentTasks.openedAt}, excluded.opened_at)` },
        })
        .returning({ taskId: recentTasks.taskId });
      if (recorded.length === 0) return 'not_found';
      // By time, not by "not among the newest ids": two openings at once each read the list as it
      // was, and a task the other one just reopened would look old to an id list and be deleted.
      // Compared by time, PostgreSQL rechecks a row the other one changed with its new opened_at,
      // so a task just reopened is never trimmed. Equal times at the edge may keep one extra row.
      await tx
        .delete(recentTasks)
        .where(
          and(
            eq(recentTasks.userId, userId),
            lt(recentTasks.openedAt, sql`(${oldestKeptTime(tx, userId)})`),
          ),
        );
      return 'recorded';
    });
  } catch (error) {
    log.warn({ err: error, taskNumber: number }, 'Could not record a recently opened task');
    return 'failed';
  }
}

/**
 * When the person opened the oldest task their list keeps (the `RECENT_TASKS_KEPT`th newest), as a
 * subquery; null while the list is shorter, so nothing is older.
 */
function oldestKeptTime(db: Pick<Db, 'select'>, userId: string) {
  return db
    .select({ openedAt: recentTasks.openedAt })
    .from(recentTasks)
    .where(eq(recentTasks.userId, userId))
    .orderBy(desc(recentTasks.openedAt))
    .offset(RECENT_TASKS_KEPT - 1)
    .limit(1);
}

/**
 * The person's list, newest first, with each task as it is now (title, board, stage). Tasks they
 * no longer see are left out (visibility.ts), so nothing of them is sent; their rows stay, and the
 * task comes back if access does.
 */
export async function recentTasksOf(db: Db, actor: Actor): Promise<RecentTaskResponse[]> {
  const userId = personOf(actor);
  if (userId === null) return [];
  const rows = await db
    .select({
      number: tasks.number,
      title: tasks.title,
      boardName: boards.name,
      stageName: boardStages.name,
      isDelivered: sql<boolean>`${boardStages.timeBehaviour} = 'done' and not ${boardStages.isAborted}`,
      typeColor: taskTypes.color,
      openedAt: recentTasks.openedAt,
    })
    .from(recentTasks)
    .innerJoin(tasks, eq(tasks.id, recentTasks.taskId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .leftJoin(taskTypes, eq(taskTypes.id, tasks.typeId))
    .where(and(eq(recentTasks.userId, userId), visibleTasks(db, actor)))
    .orderBy(desc(recentTasks.openedAt), desc(tasks.number))
    .limit(RECENT_TASKS_KEPT);
  return rows.map((row) => ({ ...row, openedAt: row.openedAt.toISOString() }));
}

/** "Limpar tudo": empties the person's own list. */
export async function clearRecentTasks(db: Db, actor: Actor): Promise<void> {
  const userId = personOf(actor);
  if (userId === null) return;
  await db.delete(recentTasks).where(eq(recentTasks.userId, userId));
}
