// When a board rule "Criar em outro quadro" waits for a person (owner, 2026-12-10; see
// board-automation-offers.ts): the move that put the task in the rule's column, if it was a
// person's own and the rule has not run for it yet, and the person a rule acts as. Shared by the
// offers, Criar, Tarefas encadeadas and the worker.
import { boardAutomationRuns, events, users, type Db, type Tx } from '@rr/db';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { BoardAutomationRow } from './board-automations.js';
import type { TaskRow } from './tasks.js';

/** The person a rule acts as, while they are an active person of the company (not a bot). */
export async function activeSaver(db: Db | Tx, companyId: string, userId: string) {
  const [saver] = await db
    .select({ id: users.id, companyId: users.companyId, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        eq(users.companyId, companyId),
        eq(users.isActive, true),
        eq(users.isBot, false),
      ),
    );
  return saver ?? null;
}

/**
 * The person's own move that put the task into the rule's column and still waits for Criar: the
 * latest move into it, made by a person (no rule behind it), for which the rule has not run. Null
 * when the task is not in that column, came there another way, or the rule already ran for it.
 */
export async function awaitingTrigger(
  db: Db | Tx,
  rule: Pick<BoardAutomationRow, 'id' | 'triggerStageId'>,
  task: Pick<TaskRow, 'id' | 'stageId'>,
): Promise<string | null> {
  if (task.stageId !== rule.triggerStageId) return null;
  const [entered] = await db
    .select({ id: events.id, actorType: events.actorType, automationId: events.automationId })
    .from(events)
    .where(
      and(
        eq(events.entityId, task.id),
        eq(events.type, 'task.moved'),
        sql`${events.payload} ->> 'toStageId' = ${rule.triggerStageId}`,
        sql`${events.payload} ->> 'fromStageId' <> ${rule.triggerStageId}`,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1);
  if (!entered || entered.actorType !== 'user' || entered.automationId !== null) return null;
  const [run] = await db
    .select({ id: boardAutomationRuns.id })
    .from(boardAutomationRuns)
    .where(
      and(
        eq(boardAutomationRuns.automationId, rule.id),
        eq(boardAutomationRuns.taskId, task.id),
        eq(boardAutomationRuns.triggerEventId, entered.id),
      ),
    );
  return run ? null : entered.id;
}
