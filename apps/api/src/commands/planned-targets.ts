// Planejamento's board (owner request 2026-12-03): a board rule "Criar em outro quadro" picks where
// it creates (the current sprint, or a fixed board), and one task may choose another board for
// itself when needed. Whoever may edit the task may choose, as for the planned hours, among the
// boards they may create tasks on; the rule still runs as whoever saved it, so the run checks
// again that they may create there. Every change goes to the Registro, and once the rule has
// created its task the field stays as it was (owner request 2026-12-03).
import { boards, canSeeBoard, taskPlannedTargets, type Tx } from '@rr/db';
import { AppError, idInput, plannedTargetBody, type Actor } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { mayCreateOn } from './board-automations.js';
import { defineCommand } from './bus.js';
import { rulesApplyingTo, taskCreatedByRule } from './planned-estimates.js';
import { lockVisibleTask, numberInput } from './tasks.js';

const sameId = (left: string, right: string) => left.toUpperCase() === right.toUpperCase();

/**
 * Chooses the board the rule `automationId` creates on for the task numbered `number`, or gives
 * the choice back to the rule (`boardId` null). For whoever may write the task; a hidden task →
 * `not_found`, a follower → `forbidden`. The rule must apply to the task and the board may not be
 * the rule's own (`invalid_planned_target`, 422); a board the person does not see → `not_found`;
 * one they may not create tasks on (locked included) → `target_not_allowed` (422). Allowed on a
 * finished task, as the hours are, until the rule has created its task from this one: from then on
 * the choice is a record (`planned_target_locked`, 409). Emits `task.planned_target_set`; nothing when unchanged.
 */
export const setPlannedTarget = defineCommand({
  name: 'tasks.setPlannedTarget',
  input: plannedTargetBody.extend({ number: numberInput, automationId: idInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const { actor } = ctx;
    const task = await lockVisibleTask(tx, actor, input.number);
    const rules = await rulesApplyingTo(tx, task);
    const rule = rules.find((each) => sameId(each.id, input.automationId));
    if (!rule) {
      throw new AppError('invalid_planned_target', 422, { automationId: input.automationId });
    }
    // Once the rule created its task, where it went is history (owner request 2026-12-03).
    if ((await taskCreatedByRule(tx, actor, rule.id, task.id)) !== null) {
      throw new AppError('planned_target_locked', 409);
    }
    const where = and(
      eq(taskPlannedTargets.taskId, task.id),
      eq(taskPlannedTargets.automationId, rule.id),
    );
    const [existing] = await tx.select().from(taskPlannedTargets).where(where);
    const before = existing?.targetBoardId ?? null;

    let after: string | null = null;
    if (input.boardId === null) {
      if (before === null) return { changed: false };
      await tx.delete(taskPlannedTargets).where(where);
    } else {
      after = await choosableBoard(tx, actor, input.boardId, rule.boardId);
      if (before !== null && sameId(before, after)) return { changed: false };
      if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
      await tx
        .insert(taskPlannedTargets)
        .values({
          companyId: task.companyId,
          taskId: task.id,
          automationId: rule.id,
          targetBoardId: after,
          setBy: actor.userId,
          setAt: ctx.now,
        })
        .onConflictDoUpdate({
          target: [taskPlannedTargets.taskId, taskPlannedTargets.automationId],
          set: { targetBoardId: after, setBy: actor.userId, setAt: ctx.now },
        });
    }
    io.emit({
      type: 'task.planned_target_set',
      entityType: 'task',
      entityId: task.id,
      payload: { automationId: rule.id, before, after },
    });
    return { changed: true };
  },
});

/** The board's id as stored, once the person may choose it for a rule of `ruleBoardId`. */
async function choosableBoard(
  tx: Tx,
  actor: Actor,
  boardId: string,
  ruleBoardId: string,
): Promise<string> {
  if (!(await canSeeBoard(tx, actor, boardId))) throw new AppError('not_found', 404);
  // The rule's own board would make the task land next to its source, never what a rule is for.
  if (sameId(boardId, ruleBoardId)) throw new AppError('invalid_planned_target', 422, { boardId });
  if (!(await mayCreateOn(tx, actor, boardId))) {
    throw new AppError('target_not_allowed', 422, { boardId });
  }
  const [board] = await tx.select({ id: boards.id }).from(boards).where(eq(boards.id, boardId));
  if (!board) throw new AppError('not_found', 404);
  return board.id;
}
