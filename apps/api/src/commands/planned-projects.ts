// Planejamento's project (owner request 2026-12-06): a board rule "Criar em outro quadro" puts the
// task it creates in the source task's project, but the owner's specification tasks live in one
// project ("123") while their Dev work belongs to another ("web build 01"). So a task may choose,
// per rule, the project of the task that rule will create from it, the same way it may choose that
// task's board ("Vai para", planned-targets.ts). The follow-ups of the created task (Revisão,
// Teste) copy their main task's project (followups.ts), so they follow the choice on their own.
// Whoever may edit the task may choose, among the projects they see; every change goes to the
// Registro, and once the rule has created its task the choice is a record and no longer changes.
import { taskPlannedProjects, type Db, type Tx } from '@rr/db';
import { AppError, idInput, plannedProjectBody } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { rulesApplyingTo, taskCreatedByRule } from './planned-estimates.js';
import { lockVisibleTask, numberInput, projectIdFor } from './tasks.js';

const sameId = (left: string | null, right: string | null) =>
  left !== null && right !== null && left.toUpperCase() === right.toUpperCase();

/** The project chosen on the task for the rule's task, or null when it takes the task's own. */
export async function chosenProjectId(
  db: Db | Tx,
  taskId: string,
  automationId: string,
): Promise<string | null> {
  const [chosen] = await db
    .select({ projectId: taskPlannedProjects.projectId })
    .from(taskPlannedProjects)
    .where(
      and(
        eq(taskPlannedProjects.taskId, taskId),
        eq(taskPlannedProjects.automationId, automationId),
      ),
    );
  return chosen?.projectId ?? null;
}

/**
 * Chooses the project of the task the rule `automationId` creates from the task numbered `number`,
 * or gives the choice back to the task's own project (`projectId` null). For whoever may write the
 * task; a hidden task → `not_found`, a follower → `forbidden`. The rule must apply to the task
 * (`invalid_planned_project`, 422); a project the person does not see → `not_found`. Allowed on a
 * finished task, as the board is, until the rule has created its task from this one: from then on
 * the choice is a record (`planned_project_locked`, 409). Emits `task.planned_project_set`;
 * nothing when unchanged.
 */
export const setPlannedProject = defineCommand({
  name: 'tasks.setPlannedProject',
  input: plannedProjectBody.extend({ number: numberInput, automationId: idInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const { actor } = ctx;
    const task = await lockVisibleTask(tx, actor, input.number);
    const rule = (await rulesApplyingTo(tx, task)).find((each) =>
      sameId(each.id, input.automationId),
    );
    if (!rule) {
      throw new AppError('invalid_planned_project', 422, { automationId: input.automationId });
    }
    // Once the rule created its task, the project it went to is history, as its board is.
    if ((await taskCreatedByRule(tx, actor, rule.id, task.id)) !== null) {
      throw new AppError('planned_project_locked', 409);
    }
    const before = await chosenProjectId(tx, task.id, rule.id);
    const where = and(
      eq(taskPlannedProjects.taskId, task.id),
      eq(taskPlannedProjects.automationId, rule.id),
    );

    let after: string | null = null;
    if (input.projectId === null) {
      if (before === null) return { changed: false };
      await tx.delete(taskPlannedProjects).where(where);
    } else {
      after = await projectIdFor(tx, actor, input.projectId);
      if (sameId(before, after)) return { changed: false };
      if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
      await tx
        .insert(taskPlannedProjects)
        .values({
          companyId: task.companyId,
          taskId: task.id,
          automationId: rule.id,
          projectId: after,
          setBy: actor.userId,
          setAt: ctx.now,
        })
        .onConflictDoUpdate({
          target: [taskPlannedProjects.taskId, taskPlannedProjects.automationId],
          set: { projectId: after, setBy: actor.userId, setAt: ctx.now },
        });
    }
    io.emit({
      type: 'task.planned_project_set',
      entityType: 'task',
      entityId: task.id,
      payload: { automationId: rule.id, before, after },
    });
    return { changed: true };
  },
});
