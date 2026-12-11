// Bulk task actions (spec §27, delivery 1 A7): one request from the selection bar, applied task
// by task.
//
// Each task goes through the same command as its single action, in its own transaction with its
// own events, so a task that is refused (a board rule, someone who cannot be assigned there, a
// task the actor cannot see) never stops or undoes the others. What is wrong with the request as
// a whole (a guest, a target board, stage, project or type the actor cannot see) is answered
// before any task changes, as the single action would answer it.
import { boardStages, assertCanSee, type Db } from '@rr/db';
import {
  AppError,
  beyondReachDetails,
  type BulkTaskAction,
  type BulkTaskResponse,
  type NextFollowupResponse,
} from '@rr/shared';
import { eq } from 'drizzle-orm';
import { addAssignees, removeAssignees } from './assignees.js';
import { ruleOffersFor } from './board-automation-offers.js';
import { executeCommand, type CommandContext } from './bus.js';
import { deliverTask } from './deliver.js';
import type { GuardRegistry } from './guards.js';
import { assertCanSomewhere } from './permissions.js';
import { deleteTask } from './task-delete.js';
import { moveTask, projectIdFor, typeIdFor, updateTask, type TaskRow } from './tasks.js';

/**
 * Applies `action` to each task in `numbers`, in that order, and says what happened to each.
 * Throws, before changing anything, `forbidden` for an actor who may edit no task (to delete: who
 * may delete none, as the single action asks), and what
 * `checkTarget` throws. An error that is not an `AppError` (a bug, the database gone) stops the
 * request there: the tasks already done stay done.
 */
export async function applyBulkAction(
  db: Db,
  ctx: CommandContext,
  numbers: number[],
  action: BulkTaskAction,
  guards?: GuardRegistry,
): Promise<BulkTaskResponse> {
  // Each task is checked again by its own command, with the reach the actor has on it: the ones
  // out of reach are refused one by one. This refuses at once someone who may do it on no task.
  const permission = action.kind === 'delete' ? 'tasks.delete' : 'tasks.edit';
  await assertCanSomewhere(db, ctx.actor, permission);
  await checkTarget(db, ctx, action);

  const response: BulkTaskResponse = {
    changed: [],
    refused: [],
    nextFollowups: [],
    ruleOffers: [],
  };
  for (const number of numbers) {
    try {
      const { followup, entered } = await applyToTask(db, ctx, number, action, guards);
      response.changed.push(number);
      if (followup !== null) response.nextFollowups.push({ number, followup });
      // The column's board rules ask first, as they do after a single move (2026-12-10).
      if (entered !== null)
        response.ruleOffers.push(...(await ruleOffersFor(db, entered, ctx.now)));
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const { code, message } = error;
      response.refused.push({ number, code, message, ...beyondReach(error) });
    }
  }
  return response;
}

/** The `details` of a refusal because the task is beyond the actor's reach; nothing for any other. */
function beyondReach(error: AppError): Pick<BulkTaskResponse['refused'][number], 'details'> {
  const details = beyondReachDetails.safeParse(error.details);
  return details.success ? { details: details.data } : {};
}

/**
 * The checks that are the same for every task: the target board and stage of a move (not
 * visible → `not_found`; a stage of another board → `validation`), and the project or type to
 * set (not visible → `not_found`). Answering them once keeps a hidden target from looking like
 * hundreds of refused tasks.
 */
async function checkTarget(db: Db, ctx: CommandContext, action: BulkTaskAction): Promise<void> {
  const { actor } = ctx;
  if (action.kind === 'move') {
    await assertCanSee('board', db, actor, action.boardId);
    await assertCanSee('stage', db, actor, action.stageId);
    const [stage] = await db
      .select({ boardId: boardStages.boardId })
      .from(boardStages)
      .where(eq(boardStages.id, action.stageId));
    if (stage?.boardId !== action.boardId) {
      const message = 'The stage belongs to another board';
      throw new AppError('validation', 400, { issues: [{ path: 'action.stageId', message }] });
    }
  }
  if (action.kind === 'setProject') {
    await projectIdFor(db, actor, action.projectId);
  }
  if (action.kind === 'setType' && action.typeId !== null) {
    await typeIdFor(db, actor, action.typeId);
  }
}

/** What one task's action left to offer: its next follow-up, and the task when it entered a column. */
type TaskOutcome = { followup: NextFollowupResponse | null; entered: TaskRow | null };
const NOTHING_TO_OFFER: TaskOutcome = { followup: null, entered: null };

/**
 * Runs the single-task command for `action` on one task. Returns the follow-up to offer when the
 * command delivered the task (`deliver`, or a `move` into a `done` stage), and the task when
 * it entered another column (whose board rules may ask to create tasks).
 */
async function applyToTask(
  db: Db,
  ctx: CommandContext,
  number: number,
  action: BulkTaskAction,
  guards: GuardRegistry | undefined,
): Promise<TaskOutcome> {
  switch (action.kind) {
    case 'deliver': {
      const { result } = await executeCommand(db, ctx, deliverTask, { number }, guards);
      return outcomeOfMove(result);
    }
    case 'move': {
      const { boardId, stageId } = action;
      const input = { number, boardId, stageId };
      const { result } = await executeCommand(db, ctx, moveTask, input, guards);
      return outcomeOfMove(result);
    }
    case 'addAssignees':
      await executeCommand(db, ctx, addAssignees, { number, userIds: action.userIds });
      return NOTHING_TO_OFFER;
    case 'removeAssignees':
      await executeCommand(db, ctx, removeAssignees, { number, userIds: action.userIds });
      return NOTHING_TO_OFFER;
    case 'clearAssignees':
      await executeCommand(db, ctx, removeAssignees, { number, userIds: 'all' });
      return NOTHING_TO_OFFER;
    case 'setDates': {
      const { kind: _kind, ...dates } = action;
      await updateFields(db, ctx, number, dates);
      return NOTHING_TO_OFFER;
    }
    case 'setProject':
      await updateFields(db, ctx, number, { projectId: action.projectId });
      return NOTHING_TO_OFFER;
    case 'setType':
      await updateFields(db, ctx, number, { typeId: action.typeId });
      return NOTHING_TO_OFFER;
    case 'setUrgent':
      await updateFields(db, ctx, number, { isUrgent: action.isUrgent });
      return NOTHING_TO_OFFER;
    case 'delete':
      await executeCommand(db, ctx, deleteTask, { number });
      return NOTHING_TO_OFFER;
  }
}

/** `tasks.update` with these field changes. */
async function updateFields(db: Db, ctx: CommandContext, number: number, changes: object) {
  await executeCommand(db, ctx, updateTask, { number, changes });
}

function outcomeOfMove(result: {
  task: TaskRow;
  nextFollowup: NextFollowupResponse | null;
  hasEnteredStage: boolean;
}): TaskOutcome {
  return { followup: result.nextFollowup, entered: result.hasEnteredStage ? result.task : null };
}
