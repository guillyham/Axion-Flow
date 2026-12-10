// Adding and taking off assignees without sending the whole list (spec §27: the selection bar's
// "Adicionar alocados", "Remover alocados" and "Remover todos os alocados").
//
// `tasks.update` takes the whole new list, which a bulk action cannot know for each task without
// reading it first, outside the task's lock. These commands read the list under the lock and
// change only the people named, with the same rules and events as `tasks.update`.
import { tasks } from '@rr/db';
import { AppError, MAX_TASK_ASSIGNEES, taskAssigneeIdsInput } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import {
  assertCanBeAssigned,
  assertMayAssign,
  assign,
  assigneesOf,
  lockVisibleTask,
  nextAssigneePosition,
  numberInput,
  unassign,
  type TaskRow,
} from './tasks.js';

/**
 * Adds people to a task's assignees, after those already there, in the order sent. Input:
 * `{ number, userIds }`. People already on the task are left where they are; when nobody is new,
 * nothing is written or emitted. A task the actor cannot see → `not_found`; someone who may not
 * be assigned on the task's board → `invalid_assignee`; someone beyond Atribuir tarefas'
 * reach → `forbidden`; more than `MAX_TASK_ASSIGNEES` in all →
 * `validation`. Emits one `task.assigned` per person added.
 */
export const addAssignees = defineCommand({
  name: 'tasks.addAssignees',
  input: z.strictObject({ number: numberInput, userIds: taskAssigneeIdsInput }),
  async run(tx, ctx, input, io): Promise<TaskRow> {
    const row = await lockVisibleTask(tx, ctx.actor, input.number);
    const assigned = await assigneesOf(tx, row.id);
    const already = new Set(assigned.map((a) => a.userId));
    const added = input.userIds.filter((userId) => !already.has(userId));
    if (added.length === 0) return row;

    if (assigned.length + added.length > MAX_TASK_ASSIGNEES) {
      const message = `A task has at most ${MAX_TASK_ASSIGNEES} assignees`;
      throw new AppError('validation', 400, { issues: [{ path: 'userIds', message }] }, message);
    }
    await assertCanBeAssigned(tx, ctx.actor, row.boardId, added);

    await tx.update(tasks).set({ updatedAt: ctx.now }).where(eq(tasks.id, row.id));
    await assign(tx, io.emit, row.id, added, nextAssigneePosition(assigned), ctx.now);
    return { ...row, updatedAt: ctx.now };
  },
});

/**
 * Takes people off a task's assignees. Input: `{ number, userIds }`, or `userIds: 'all'` for
 * everyone. People named who are not on the task are ignored; when nobody is taken off, nothing
 * is written or emitted. A task the actor cannot see → `not_found`. Emits one `task.unassigned`
 * per person taken off, in their order on the task.
 */
export const removeAssignees = defineCommand({
  name: 'tasks.removeAssignees',
  input: z.strictObject({
    number: numberInput,
    userIds: z.union([taskAssigneeIdsInput, z.literal('all')]),
  }),
  async run(tx, ctx, input, io): Promise<TaskRow> {
    const row = await lockVisibleTask(tx, ctx.actor, input.number);
    const assigned = await assigneesOf(tx, row.id);
    const named = new Set(input.userIds === 'all' ? [] : input.userIds);
    const removed = assigned
      .filter((a) => input.userIds === 'all' || named.has(a.userId))
      .map((a) => a.userId);
    if (removed.length === 0) return row;
    // Taking someone off is as much a choice about them as putting them on.
    await assertMayAssign(tx, ctx.actor, removed);

    await tx.update(tasks).set({ updatedAt: ctx.now }).where(eq(tasks.id, row.id));
    await unassign(tx, io.emit, row, removed, ctx.now);
    return { ...row, updatedAt: ctx.now };
  },
});
