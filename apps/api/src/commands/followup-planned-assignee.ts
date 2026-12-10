// The person a chain step is planned for (owner, 2026-12-03): any step of Tarefas seguintes, the
// board's own chain or one a cross-board rule created, may name who its task goes to before it
// exists. Whoever creates the task, by Criar or by the delivery prompt, makes it with that person
// assigned (followups.ts). The same rules as for assignees on the task's board apply: whoever may
// edit the main task decides, and only someone the assignee pickers offer there may be picked.
import { activePeopleWhoSeeBoard, assertCanSee, taskFollowups, tasks } from '@rr/db';
import { AppError, followupPlannedAssigneeBody, idInput } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { assertMayAssign } from './tasks.js';
import { assertCanWriteTask } from './task-write-access.js';

/**
 * Picks, changes or clears (null) the person for one chain step. Input: `{ id, userId }` (the
 * step). A step the actor does not see → `not_found`; someone who may not edit its main task →
 * `forbidden`; a person not offered on the main task's board, or a bot → `invalid_assignee` (422);
 * a person, picked or replaced, beyond Atribuir tarefas' reach → `forbidden`;
 * a step whose task exists already → `already_created` (409): its real assignees are on that task.
 * Emits `followup.planned_assignee_set` on the main task; nothing when it is already that person.
 */
export const setFollowupPlannedAssignee = defineCommand({
  name: 'followups.setPlannedAssignee',
  input: followupPlannedAssigneeBody.extend({ id: idInput }),
  async run(tx, ctx, input, io): Promise<{ changed: boolean }> {
    const { actor } = ctx;
    await assertCanSee('followup', tx, actor, input.id);
    const itemOfCompany = and(
      eq(taskFollowups.id, input.id),
      eq(taskFollowups.companyId, actor.companyId),
    );
    const [seen] = await tx
      .select({ mainTaskId: taskFollowups.taskId })
      .from(taskFollowups)
      .where(itemOfCompany);
    if (!seen) throw new AppError('not_found', 404);
    // The main task first, then the step, as creating a follow-up locks them (followups.ts).
    const [main] = await tx.select().from(tasks).where(eq(tasks.id, seen.mainTaskId)).for('share');
    const [item] = await tx.select().from(taskFollowups).where(itemOfCompany).for('update');
    if (!main || !item) throw new AppError('not_found', 404);
    await assertCanWriteTask(tx, actor, main);
    if (item.createdTaskId !== null) throw new AppError('already_created', 409);

    const before = item.plannedAssigneeId;
    let after: string | null = null;
    if (input.userId !== null) {
      const offered = await activePeopleWhoSeeBoard(tx, actor.companyId, main.boardId);
      const person = offered.find((id) => id.toUpperCase() === input.userId!.toUpperCase());
      if (!person) throw new AppError('invalid_assignee', 422, { userId: input.userId });
      after = person;
    }
    if (before?.toUpperCase() === after?.toUpperCase()) return { changed: false };
    // Replacing or clearing a person is a choice about them as much as picking them (Atribuir).
    await assertMayAssign(
      tx,
      actor,
      [before, after].filter((person): person is string => person !== null),
    );

    await tx
      .update(taskFollowups)
      .set({ plannedAssigneeId: after })
      .where(eq(taskFollowups.id, item.id));
    io.emit({
      type: 'followup.planned_assignee_set',
      entityType: 'task',
      entityId: main.id,
      payload: { followupId: item.id, typeId: item.typeId, before, after },
    });
    return { changed: true };
  },
});
