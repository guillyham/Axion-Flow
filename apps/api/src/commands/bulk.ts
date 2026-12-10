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
  type BulkTaskAction,
  type BulkTaskResponse,
  type NextFollowupResponse,
} from '@rr/shared';
import { eq } from 'drizzle-orm';
import { addAssignees, removeAssignees } from './assignees.js';
import { executeCommand, type CommandContext } from './bus.js';
import { deliverTask } from './deliver.js';
import type { GuardRegistry } from './guards.js';
import { assertCanSomewhere } from './permissions.js';
import { deleteTask } from './task-delete.js';
import { moveTask, projectIdFor, typeIdFor, updateTask } from './tasks.js';

/**
 * Applies `action` to each task in `numbers`, in that order, and says what happened to each.
 * Throws, before changing anything, `forbidden` for an actor who may not write tasks, and what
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
  // out of reach are refused one by one. This refuses at once someone who may write no task at all.
  await assertCanSomewhere(db, ctx.actor, 'tasks.edit');
  if (action.kind === 'delete') await assertCanSomewhere(db, ctx.actor, 'tasks.delete');
  await checkTarget(db, ctx, action);

  const response: BulkTaskResponse = { changed: [], refused: [], nextFollowups: [] };
  for (const number of numbers) {
    try {
      const followup = await applyToTask(db, ctx, number, action, guards);
      response.changed.push(number);
      if (followup !== null) response.nextFollowups.push({ number, followup });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      response.refused.push({ number, code: error.code, message: error.message });
    }
  }
  return response;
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

/**
 * Runs the single-task command for `action` on one task. Returns the follow-up to offer when the
 * command delivered the task (`deliver`, or a `move` into a `done` stage), else null.
 */
async function applyToTask(
  db: Db,
  ctx: CommandContext,
  number: number,
  action: BulkTaskAction,
  guards: GuardRegistry | undefined,
): Promise<NextFollowupResponse | null> {
  switch (action.kind) {
    case 'deliver': {
      const { result } = await executeCommand(db, ctx, deliverTask, { number }, guards);
      return result.nextFollowup;
    }
    case 'move': {
      const { boardId, stageId } = action;
      const input = { number, boardId, stageId };
      const { result } = await executeCommand(db, ctx, moveTask, input, guards);
      return result.nextFollowup;
    }
    case 'addAssignees':
      await executeCommand(db, ctx, addAssignees, { number, userIds: action.userIds });
      return null;
    case 'removeAssignees':
      await executeCommand(db, ctx, removeAssignees, { number, userIds: action.userIds });
      return null;
    case 'clearAssignees':
      await executeCommand(db, ctx, removeAssignees, { number, userIds: 'all' });
      return null;
    case 'setDates': {
      const { kind: _kind, ...dates } = action;
      await updateFields(db, ctx, number, dates);
      return null;
    }
    case 'setProject':
      await updateFields(db, ctx, number, { projectId: action.projectId });
      return null;
    case 'setType':
      await updateFields(db, ctx, number, { typeId: action.typeId });
      return null;
    case 'setUrgent':
      await updateFields(db, ctx, number, { isUrgent: action.isUrgent });
      return null;
    case 'delete':
      await executeCommand(db, ctx, deleteTask, { number });
      return null;
  }
}

/** `tasks.update` with these field changes. */
async function updateFields(db: Db, ctx: CommandContext, number: number, changes: object) {
  await executeCommand(db, ctx, updateTask, { number, changes });
}
