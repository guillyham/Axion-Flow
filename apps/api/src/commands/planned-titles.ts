// The title of the task a board rule creates (owner request 2026-12-08): a rule "Criar em outro
// quadro" copies the source task's title, but a specification titled "[ESPECIFICAR] Tratar RG…"
// should make a sprint task without the prefix. So a task may plan, per rule, the title of the
// task that rule will create from it, the same way it may choose that task's board ("Vai para",
// planned-targets.ts) and project (planned-projects.ts). Whoever may edit the task may plan it;
// every change goes to the Registro, and once the rule has created its task the title is a record
// and no longer changes.
import { taskPlannedTitles, type Db, type Tx } from '@rr/db';
import { AppError, idInput, plannedTitleBody } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { rulesApplyingTo, taskCreatedByRule } from './planned-estimates.js';
import { lockVisibleTask, numberInput } from './tasks.js';

const sameId = (left: string, right: string) => left.toUpperCase() === right.toUpperCase();

/** The title planned on the task for the rule's task, or null when it takes the task's own. */
export async function plannedTitleOf(
  db: Db | Tx,
  taskId: string,
  automationId: string,
): Promise<string | null> {
  const [planned] = await db
    .select({ title: taskPlannedTitles.title })
    .from(taskPlannedTitles)
    .where(
      and(eq(taskPlannedTitles.taskId, taskId), eq(taskPlannedTitles.automationId, automationId)),
    );
  return planned?.title ?? null;
}

/**
 * The title to keep for the rule's task: null (the task's own) when the person cleared the field
 * or typed the task's own title back, so undoing the change never leaves a copy behind that would
 * miss a later rename of the task.
 */
function titleToKeep(typed: string | null, sourceTitle: string): string | null {
  if (typed === null || typed === '' || typed === sourceTitle) return null;
  return typed;
}

/**
 * Plans the title of the task the rule `automationId` creates from the task numbered `number`, or
 * gives it back to the task's own title (`title` null, empty or the task's own). For whoever may
 * write the task; a hidden task → `not_found`, a follower → `forbidden`. The rule must apply to the
 * task (`invalid_planned_title`, 422). Allowed on a finished task, as the board is, until the rule
 * has created its task from this one: from then on the title is a record (`planned_title_locked`,
 * 409). Emits `task.planned_title_set`; nothing when unchanged.
 */
export const setPlannedTitle = defineCommand({
  name: 'tasks.setPlannedTitle',
  input: plannedTitleBody.extend({ number: numberInput, automationId: idInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const { actor } = ctx;
    const task = await lockVisibleTask(tx, actor, input.number);
    const rule = (await rulesApplyingTo(tx, task)).find((each) =>
      sameId(each.id, input.automationId),
    );
    if (!rule) {
      throw new AppError('invalid_planned_title', 422, { automationId: input.automationId });
    }
    // Once the rule created its task, the title it took is history, as its board is.
    if ((await taskCreatedByRule(tx, actor, rule.id, task.id)) !== null) {
      throw new AppError('planned_title_locked', 409);
    }
    const before = await plannedTitleOf(tx, task.id, rule.id);
    const after = titleToKeep(input.title, task.title);
    if (before === after) return { changed: false };

    const where = and(
      eq(taskPlannedTitles.taskId, task.id),
      eq(taskPlannedTitles.automationId, rule.id),
    );
    if (after === null) {
      await tx.delete(taskPlannedTitles).where(where);
    } else {
      if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
      await tx
        .insert(taskPlannedTitles)
        .values({
          companyId: task.companyId,
          taskId: task.id,
          automationId: rule.id,
          title: after,
          setBy: actor.userId,
          setAt: ctx.now,
        })
        .onConflictDoUpdate({
          target: [taskPlannedTitles.taskId, taskPlannedTitles.automationId],
          set: { title: after, setBy: actor.userId, setAt: ctx.now },
        });
    }
    io.emit({
      type: 'task.planned_title_set',
      entityType: 'task',
      entityId: task.id,
      payload: { automationId: rule.id, before, after },
    });
    return { changed: true };
  },
});
