// Bulk task actions (spec §27, delivery 1 A7): what the kanban selection bar and the column menu
// send in one request, and what the server answers. The server applies the action task by task,
// each as its own command, so one task's refusal never stops the others.
import { z } from 'zod';
import { permissionKeyList, reachList } from '../permissions.js';
import { hasAnyField, idInput, isoDateTime, NO_FIELDS_MESSAGE } from './common.js';
import {
  nextFollowupResponse,
  ruleTasksOfferResponse,
  TASK_NUMBER_MAX,
  taskAssigneeIdsInput,
  taskProjectIdInput,
} from './task.js';

/** The most tasks one bulk request may name. */
export const MAX_BULK_TASKS = 500;

const taskNumber = z.number().int().positive().max(TASK_NUMBER_MAX);

/** The people an assignee action names: at least one, each at most once. */
const someAssigneeIds = taskAssigneeIdsInput.refine((ids) => ids.length > 0, 'At least one person');

/** The desired dates to set. A key left out is not changed; `null` clears that date. */
const setDatesAction = z
  .strictObject({
    kind: z.literal('setDates'),
    desiredStartAt: isoDateTime.nullable().optional(),
    desiredDueAt: isoDateTime.nullable().optional(),
  })
  .refine(({ kind: _kind, ...dates }) => hasAnyField(dates), NO_FIELDS_MESSAGE);

/**
 * What to do to every task:
 * - `deliver`: move into the first `done` stage of the task's own board ("Entregar tarefas");
 * - `move`: to `stageId`, a stage of `boardId`, which may be another board ("Alterar etapa e quadro");
 * - `addAssignees` / `removeAssignees` / `clearAssignees`: the task's assignees;
 * - `setDates`, `setProject`, `setType`, `setUrgent`: those fields; `null` clears;
 * - `delete`: the soft delete of `DELETE /tasks/:number`.
 */
export const bulkTaskAction = z.union([
  z.strictObject({ kind: z.literal('deliver') }),
  z.strictObject({ kind: z.literal('move'), boardId: idInput, stageId: idInput }),
  z.strictObject({ kind: z.literal('addAssignees'), userIds: someAssigneeIds }),
  z.strictObject({ kind: z.literal('removeAssignees'), userIds: someAssigneeIds }),
  z.strictObject({ kind: z.literal('clearAssignees') }),
  setDatesAction,
  z.strictObject({ kind: z.literal('setProject'), projectId: taskProjectIdInput }),
  z.strictObject({ kind: z.literal('setType'), typeId: idInput.nullable() }),
  z.strictObject({ kind: z.literal('setUrgent'), isUrgent: z.boolean() }),
  z.strictObject({ kind: z.literal('delete') }),
]);
export type BulkTaskAction = z.infer<typeof bulkTaskAction>;

/** `POST /tasks/bulk`: 1 to `MAX_BULK_TASKS` distinct task numbers, applied in the order sent. */
export const bulkTaskBody = z.strictObject({
  numbers: z
    .array(taskNumber)
    .min(1)
    .max(MAX_BULK_TASKS)
    .refine((numbers) => new Set(numbers).size === numbers.length, 'Each task at most once'),
  action: bulkTaskAction,
});
export type BulkTaskBody = z.input<typeof bulkTaskBody>;

/** A permission's 403 whose switch is on, but not as far as the task: `missingPermission`'s details. */
export const beyondReachDetails = z.object({
  permission: z.enum(permissionKeyList),
  reach: z.enum(reachList),
});

/**
 * What a bulk action answers, each list in the order the numbers were sent:
 * - `changed`: the tasks the action was applied to (a task that already was as asked counts);
 * - `refused`: the others, with the error code and message the single action would have
 *   answered. A task the actor cannot see is `not_found`, exactly like a number no task has. One
 *   beyond how far their permission reaches says which permission and its reach (`details`);
 * - `nextFollowups`: for each task the action delivered whose chain has a follow-up next still to
 *   be created, that follow-up. Nothing is created: the client asks once, listing them (§22).
 */
export const bulkTaskResponse = z.object({
  changed: z.array(z.number().int()),
  refused: z.array(
    z.object({
      number: z.number().int(),
      code: z.string(),
      message: z.string(),
      details: beyondReachDetails.optional(),
    }),
  ),
  nextFollowups: z.array(z.object({ number: z.number().int(), followup: nextFollowupResponse })),
  /** What the board rules would create from the tasks this moved, asking first. */
  ruleOffers: z.array(ruleTasksOfferResponse),
});
export type BulkTaskResponse = z.infer<typeof bulkTaskResponse>;
