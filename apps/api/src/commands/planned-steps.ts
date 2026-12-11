// The steps a "Criar em outro quadro" rule creates from one task, changed on that task (owner,
// 2026-12-10: "a per task option, set a stage ongoing and remove/add stage"). The rule's own task
// stays first; the steps after it, which the target board's chain gives by default, may be removed,
// added (any type of the company) and moved, for this task only. The rule and the target board's
// chain stay as they are. The board's own steps again give the task back to the rule, so a later
// change of the board's chain reaches it. Who may change them, and when they become a record, are
// as for the hours (planned-estimates.ts). Contínua is set with the hours (`tasks.setPlannedEstimate`).
import { taskPlannedSteps, taskTypes, type Tx } from '@rr/db';
import { AppError, idInput, plannedStepsBody } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { boardStepsOf, stepsChangedOnTask, targetForTask } from './board-automation-target.js';
import { defineCommand } from './bus.js';
import {
  latestCreatedTask,
  plannedStepsOf,
  plannerOf,
  rulesApplyingTo,
  stepOf,
} from './planned-estimates.js';
import { assertMayAssign, lockVisibleTask, numberInput } from './tasks.js';

/**
 * Sets the steps after the rule's own task, for this task. Input: `{ number, automationId,
 * typeIds }`. For whoever may edit the task (as its hours); a hidden task → `not_found`, a follower
 * → `forbidden`. A rule that does not act on the task → `invalid_planned_type` (422); the rule's
 * own type or a type of another company → `invalid_followup` (422); once the rule has created its
 * task → `planned_estimate_locked` (409); removing a step planned for somebody beyond Atribuir
 * tarefas' reach → `forbidden` (403). Emits `task.planned_steps_set` with the steps before and
 * after; nothing when they are the same.
 */
export const setPlannedSteps = defineCommand({
  name: 'tasks.setPlannedSteps',
  input: plannedStepsBody.extend({ number: numberInput, automationId: idInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const { actor } = ctx;
    const task = await lockVisibleTask(tx, actor, input.number);
    const rules = await rulesApplyingTo(tx, task);
    const rule = rules.find((each) => each.id.toUpperCase() === input.automationId.toUpperCase());
    if (!rule) {
      throw new AppError('invalid_planned_type', 422, { automationId: input.automationId });
    }
    if ((await latestCreatedTask(tx, rule.id, task.id)) !== null) {
      throw new AppError('planned_estimate_locked', 409, { automationId: rule.id });
    }
    await assertStepTypes(tx, actor.companyId, rule.createdTypeId, input.typeIds);

    const { target } = await targetForTask(tx, task.companyId, rule, task.id, ctx.now);
    const boardSteps = await boardStepsOf(tx, rule.createdTypeId, target?.id ?? null);
    const before = (await stepsChangedOnTask(tx, rule, task.id)) ?? boardSteps;
    if (isSameList(before, input.typeIds)) return { changed: false };
    // The rule creates no task for a step left out, so the person planned for it is not assigned:
    // the same as clearing their name (Atribuir), as in the task's own chain (chain-steps.ts).
    await assertMayAssign(tx, actor, await peopleLeftOut(tx, task.id, before, input.typeIds));

    await tx
      .delete(taskPlannedSteps)
      .where(and(eq(taskPlannedSteps.taskId, task.id), eq(taskPlannedSteps.automationId, rule.id)));
    // The board's own steps: no rows, so the task follows the board's chain again.
    if (!isSameList(boardSteps, input.typeIds)) {
      const setBy = plannerOf(actor);
      await tx.insert(taskPlannedSteps).values(
        [rule.createdTypeId, ...input.typeIds].map((taskTypeId, position) => ({
          companyId: task.companyId,
          taskId: task.id,
          automationId: rule.id,
          position,
          taskTypeId,
          setBy,
          setAt: ctx.now,
        })),
      );
    }
    io.emit({
      type: 'task.planned_steps_set',
      entityType: 'task',
      entityId: task.id,
      payload: { automationId: rule.id, before, after: input.typeIds },
    });
    return { changed: true };
  },
});

/** Steps are types of the company, never the rule's own type (that is the task before them). */
async function assertStepTypes(
  tx: Tx,
  companyId: string,
  createdTypeId: string,
  typeIds: string[],
) {
  if (typeIds.some((typeId) => typeId.toUpperCase() === createdTypeId.toUpperCase())) {
    throw new AppError('invalid_followup', 422);
  }
  if (typeIds.length === 0) return;
  const found = await tx
    .select({ id: taskTypes.id })
    .from(taskTypes)
    .where(and(eq(taskTypes.companyId, companyId), inArray(taskTypes.id, typeIds)));
  if (found.length !== typeIds.length) throw new AppError('invalid_followup', 422);
}

/** The people planned for the steps that are in `before` and no longer in `after`. */
async function peopleLeftOut(
  tx: Tx,
  taskId: string,
  before: string[],
  after: string[],
): Promise<string[]> {
  const kept = new Set(after.map((typeId) => typeId.toUpperCase()));
  const leftOut = before.filter((typeId) => !kept.has(typeId.toUpperCase()));
  const planned = await plannedStepsOf(tx, taskId);
  return leftOut.flatMap((typeId) => stepOf(planned, typeId).plannedAssignee?.id ?? []);
}

function isSameList(first: string[], second: string[]): boolean {
  if (first.length !== second.length) return false;
  return first.every((typeId, index) => typeId.toUpperCase() === second[index]!.toUpperCase());
}
