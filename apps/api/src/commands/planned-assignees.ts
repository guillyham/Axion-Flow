// Planejamento's person per step (owner's combined design, 2026-12-03): who planning picked to do
// each task a board rule "Criar em outro quadro" will create from this one, next to its hours. The
// rule assigns them when it creates the task (board-automation-apply.ts), and the steps after it
// carry the person until their task is created (followups.ts). Same permissions and lock as the
// hours (planned-estimates.ts), on the same step row.
import { AppError, idInput, plannedAssigneeBody } from '@rr/shared';
import { defineCommand } from './bus.js';
import {
  assignablePeopleOn,
  plannedRowFor,
  plannerOf,
  savedStep,
  saveStep,
} from './planned-estimates.js';
import { assertMayAssign, lockVisibleTask, numberInput } from './tasks.js';

/**
 * Picks, changes or clears (null) the person for one type on a task. Input: `{ number,
 * taskTypeId, userId }`. For whoever may write the task (as for its hours); a hidden task →
 * `not_found`, a follower → `forbidden`. The type must be a row of a rule that applies to the task
 * (`invalid_planned_type`, 422), except to clear a person left from a rule changed since. The
 * person must be someone the assignee pickers offer on the board the rule goes to today, which
 * never includes a bot (`invalid_assignee`, 422); one beyond Atribuir tarefas' reach is
 * `forbidden` (403). Refused once the rule has created its task
 * (`planned_estimate_locked`, 409). Clearing the person keeps the step's hours. Emits
 * `task.planned_assignee_set`; nothing when it is already that person.
 */
export const setPlannedAssignee = defineCommand({
  name: 'tasks.setPlannedAssignee',
  input: plannedAssigneeBody.extend({ number: numberInput, taskTypeId: idInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const { actor } = ctx;
    const task = await lockVisibleTask(tx, actor, input.number);
    const existing = await savedStep(tx, task.id, input.taskTypeId);
    const before = existing?.plannedAssigneeId ?? null;
    if (before?.toUpperCase() === input.userId?.toUpperCase()) return { changed: false };

    const planned = await plannedRowFor(tx, actor, task, input.taskTypeId, ctx.now);
    let typeId = existing?.taskTypeId ?? null;
    let userId: string | null = null;
    if (input.userId !== null) {
      if (!planned) {
        throw new AppError('invalid_planned_type', 422, { taskTypeId: input.taskTypeId });
      }
      const offered = await assignablePeopleOn(
        tx,
        task.companyId,
        planned.group.target?.id ?? null,
      );
      const person = offered.find((each) => each.id.toUpperCase() === input.userId!.toUpperCase());
      if (!person) throw new AppError('invalid_assignee', 422, { userId: input.userId });
      typeId = planned.row.typeId;
      userId = person.id;
    }
    // Replacing or clearing a person is a choice about them as much as picking them (Atribuir).
    await assertMayAssign(
      tx,
      actor,
      [before, userId].filter((person): person is string => person !== null),
    );
    if (typeId === null) return { changed: false };

    await saveStep(
      tx,
      task,
      typeId,
      {
        estimateMinutes: existing?.estimateMinutes ?? null,
        isOngoing: existing?.isOngoing ?? false,
        plannedAssigneeId: userId,
      },
      plannerOf(actor),
      ctx.now,
    );
    io.emit({
      type: 'task.planned_assignee_set',
      entityType: 'task',
      entityId: task.id,
      payload: { taskTypeId: typeId, before, after: userId },
    });
    return { changed: true };
  },
});
