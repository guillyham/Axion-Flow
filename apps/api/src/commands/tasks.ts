// Tasks: create, edit, move. Deleting is in task-delete.ts.
//
// Locks, in the order of the list at the top of bus.ts: board (create only, shared) → the stage
// the task goes to → the task → the company's number counter (create only). Assignees are changed
// only while holding their task's row. Holding the stage row means nobody else is putting a task
// into that stage, so the position worked out below is free. Neighbours are read with locking
// reads, so nobody moves them away before this commits. Should a race still be lost,
// `executeCommand` runs the command again.
//
// Timers (spec §19): moving a task into a `paused` or `done` stage stops every timer running on it,
// in the move's transaction; moving it into a `counting` stage starts none (only play does).
// Taking someone off a task stops their timer on it. The stopping itself is in timers.ts.
import {
  assertCanSee,
  boards,
  boardStages,
  canSee,
  canSeeBoardOfTask,
  canSeeTask,
  deletedTasks,
  isInFinishedStage,
  lockedChangesAmong,
  projects,
  taskAssignees,
  taskCounters,
  taskFollowers,
  tasks,
  taskTypes,
  users,
  activePeopleWhoSeeBoard,
  type Db,
  type Tx,
} from '@rr/db';
import {
  AppError,
  createTaskInput,
  moveTaskBody,
  newId,
  positionBetween,
  PROJECT_REQUIRED_MESSAGE,
  reachOf,
  TASK_NUMBER_MAX,
  updateTaskBody,
  type Actor,
  type NextFollowupResponse,
  type ReopenReasonInput,
} from '@rr/shared';
import { and, asc, desc, eq, gt, inArray, lt, max, ne } from 'drizzle-orm';
import { z } from 'zod';
import { assertBoardOpen, holdChainRules, lockStateOf } from './board-lock.js';
import { defineCommand, type CommandContext, type CommandIO, type Emit } from './bus.js';
import { checkColumnRules, emitBypassed } from './column-rules.js';
import {
  followRuleOfNewBoard,
  followRuleOfNewType,
  followRuleOfReopened,
  roundStepsUnderRule,
} from './chain-rule-follow.js';
import { chainRuleFor } from './chain-rules.js';
import {
  insertChainItems,
  withFollowupDetails,
  nextFollowupAfter,
  offersNextFollowup,
  startRoundIfDue,
  chainItemOfEvent,
} from './chain.js';
import { changedFields } from './changes.js';
import { storedDescription } from './description.js';
import { sameDescriptionContent } from './description-equivalence.js';
import { materializeDescriptionImages } from './description-images.js';
import { organizedEntryGap } from './organized-entry.js';
import {
  assertCan,
  assertCanReopenTask,
  assertCanSomewhere,
  assignableAmong,
  isAdministrator,
  missingPermission,
  permissionsOf,
} from './permissions.js';
import { stopTimersOnTask } from './timers.js';
import { taskVersion } from './task-version.js';
import { assertDescriptionEditor } from './description-edit.js';
import { assertCanWriteTask } from './task-write-access.js';
export { assertCanEditTask, assertCanWriteTask } from './task-write-access.js';

export type TaskRow = typeof tasks.$inferSelect;

/** What the `task.move` guards get: the task as it is, and where it is going. */
export type TaskMoveSubject = {
  task: TaskRow;
  fromBoardId: string;
  toBoardId: string;
  fromStageId: string;
  toStageId: string;
  fromPosition: string;
  toPosition: string;
};

/** A task number as a command takes it. */
export const numberInput = z.number().int().positive().max(TASK_NUMBER_MAX);

function invalid(path: string, message: string): AppError {
  return new AppError('validation', 400, { issues: [{ path, message }] });
}

const iso = (date: Date | null) => (date === null ? null : date.toISOString());
const toDate = (value: string | null) => (value === null ? null : new Date(value));

/**
 * The task with that number in the actor's company, if the actor can see it. Hidden, another
 * company's or missing → `not_found`, all the same.
 */
export async function visibleTaskByNumber(
  db: Db | Tx,
  actor: Actor,
  number: number,
): Promise<TaskRow> {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, actor.companyId), eq(tasks.number, number)));
  if (!task || !(await canSeeTask(db, actor, task.id))) throw new AppError('not_found', 404);
  return task;
}

/** The refusal for a follower: they read the task and comment; the web says it in pt-BR. */
function followerOnly(): AppError {
  const message = 'Following a task lets you read it and comment, nothing more';
  return new AppError('forbidden', 403, { reason: 'follower_only' }, message);
}

/**
 * Throws `forbidden` (`details.reason: 'follower_only'`) when the actor sees the task only because
 * it follows it, even with "pode editar": what needs the board (moving it between stages,
 * delivering, deleting, cloning, time, adding followers) stays with those who see the board. Ask it
 * after the visibility check.
 */
export async function assertSeesBoardOfTask(db: Db | Tx, actor: Actor, taskId: string) {
  if (await canSeeBoardOfTask(db, actor, taskId)) return;
  throw followerOnly();
}

/** Whether the actor follows the task (Seguidores). */
async function isFollowing(db: Db | Tx, actor: Actor, taskId: string): Promise<boolean> {
  const userId = actor.kind === 'user' ? actor.userId : null;
  if (userId === null) return false;
  const [following] = await db
    .select({ userId: taskFollowers.userId })
    .from(taskFollowers)
    .where(and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.userId, userId)));
  return following !== undefined;
}

/**
 * Throws `forbidden` unless the actor may post a comment on this task: Editar tarefas reaching
 * it, where a task it follows counts as its own (following is asking to take part in the
 * conversation), and a follower comments without seeing the board. Own is the narrowest reach, so
 * on a followed task the switch on at any reach is enough. The 1:1 port of the old rule
 * (`tasks.work_on_own` on one's own or followed task, `tasks.edit_others` on any other).
 */
export async function assertCanCommentOn(
  db: Db | Tx,
  actor: Actor,
  task: Pick<TaskRow, 'id' | 'createdBy'>,
): Promise<void> {
  if (await isFollowing(db, actor, task.id)) {
    await assertCanSomewhere(db, actor, 'tasks.edit');
    return;
  }
  await assertCan(db, actor, 'tasks.edit', { task });
}

/**
 * Throws `forbidden` unless the actor may edit its own comments: Editar tarefas switched on, at
 * whatever reach, whatever the task. The 1:1 port of the old rule (either task-writing switch, no
 * task asked), so a comment stays editable after its task left the author's reach.
 */
export async function assertCanEditOwnComments(db: Db | Tx, actor: Actor): Promise<void> {
  await assertCanSomewhere(db, actor, 'tasks.edit');
}

/**
 * How every command that edits one existing task starts (deleting asks its own switch instead,
 * task-delete.ts): the task the actor can see, locked
 * for update, for an actor who may write it (`assertCanWriteTask`). Not visible, or deleted
 * meanwhile → `not_found`; not allowed → `forbidden`.
 */
export async function lockVisibleTask(tx: Tx, actor: Actor, number: number): Promise<TaskRow> {
  const found = await visibleTaskByNumber(tx, actor, number);
  await assertCanWriteTask(tx, actor, found);
  return lockTask(tx, found.id);
}

/**
 * `lockVisibleTask`, with its board's chain rules held first (`holdChainRules`), for a command that
 * makes the task follow them or compares it with them. Moved to another board meanwhile →
 * `conflict` (409), as `tasks.move` answers.
 */
export async function lockVisibleTaskAndRules(
  tx: Tx,
  actor: Actor,
  number: number,
): Promise<TaskRow> {
  const found = await visibleTaskByNumber(tx, actor, number);
  await assertCanWriteTask(tx, actor, found);
  await holdChainRules(tx, found.boardId);
  const task = await lockTask(tx, found.id);
  if (task.boardId !== found.boardId)
    throw new AppError('conflict', 409, undefined, 'The task changed boards during this change');
  return task;
}

/**
 * The row of a task the actor was already found to see, locked for update. Deleted between that
 * check and the lock → `not_found`: gone all the same.
 */
export async function lockTask(tx: Tx, taskId: string): Promise<TaskRow> {
  const [row] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for('update');
  if (!row) throw new AppError('not_found', 404);
  return row;
}

/** The people chain steps are planned for, each once. */
function plannedAssigneesOf(details: { plannedAssigneeId?: string }[] = []): string[] {
  const ids = details.flatMap((detail) =>
    detail.plannedAssigneeId ? [detail.plannedAssigneeId] : [],
  );
  return [...new Set(ids)];
}

/**
 * Checks that each of `userIds` can be assigned to a task on the board at all: an active person
 * of the actor's company who sees the board. The first who cannot → `invalid_assignee` (422),
 * with the id in `details.userId`; unknown ids and people of other companies are refused the
 * same way. Not about what the actor may do: `assertCanBeAssigned` adds that.
 */
export async function assertAssignableOnBoard(
  tx: Tx,
  actor: Actor,
  boardId: string,
  userIds: string[],
) {
  if (userIds.length === 0) return;
  // The same list the assignee pickers offer (`GET /boards/:id/people`), so they never disagree.
  const seeing = new Set(
    (await activePeopleWhoSeeBoard(tx, actor.companyId, boardId)).map((id) => id.toUpperCase()),
  );
  for (const userId of userIds) {
    if (!seeing.has(userId.toUpperCase())) {
      throw new AppError('invalid_assignee', 422, { userId });
    }
  }
}

/**
 * Atribuir tarefas for each of `userIds`: the switch must be on, and each person within its reach
 * ("só a si", the actor's team, or everyone). Any beyond it → 403 `{ permission, reach }`.
 * Asked for whoever is put on a task and for whoever is taken off it.
 */
export async function assertMayAssign(tx: Db | Tx, actor: Actor, userIds: string[]) {
  if (userIds.length === 0) return;
  const assignable = await assignableAmong(tx, actor, userIds);
  if (userIds.every((personId) => assignable.has(personId))) return;
  const reach = reachOf(await permissionsOf(tx, actor), 'tasks.assign');
  throw missingPermission('tasks.assign', reach);
}

/**
 * Every door that chooses assignees asks this: the people are assignable on the board
 * (`assertAssignableOnBoard`, 422), then the actor may assign each of them (`assertMayAssign`,
 * 403). Starting a timer, which assigns only the person who starts it, asks the first alone
 * (play.ts).
 */
export async function assertCanBeAssigned(
  tx: Tx,
  actor: Actor,
  boardId: string,
  userIds: string[],
) {
  await assertAssignableOnBoard(tx, actor, boardId, userIds);
  await assertMayAssign(tx, actor, userIds);
}

/** The task's assignees, in order. */
export async function assigneesOf(tx: Tx, taskId: string) {
  return tx
    .select({ userId: taskAssignees.userId, position: taskAssignees.position })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, taskId))
    .orderBy(asc(taskAssignees.position));
}

/** Each task's assignees with their names, in order, by task id. */
export async function namedAssigneesOf(
  db: Db | Tx,
  taskIds: string[],
): Promise<Map<string, { id: string; name: string }[]>> {
  const byTask = new Map<string, { id: string; name: string }[]>();
  if (taskIds.length === 0) return byTask;
  const assigned = await db
    .select({ taskId: taskAssignees.taskId, id: users.id, name: users.name })
    .from(taskAssignees)
    .innerJoin(users, eq(users.id, taskAssignees.userId))
    .where(inArray(taskAssignees.taskId, taskIds))
    .orderBy(asc(taskAssignees.taskId), asc(taskAssignees.position));
  for (const { taskId, id, name } of assigned) {
    byTask.set(taskId, [...(byTask.get(taskId) ?? []), { id, name }]);
  }
  return byTask;
}

/** The position a person added after `assigned` gets. */
export function nextAssigneePosition(assigned: { position: number }[]): number {
  return assigned.reduce((next, a) => Math.max(next, a.position + 1), 0);
}

/** Adds the people from position `from` on, emitting one `task.assigned` each, in order. */
export async function assign(
  tx: Tx,
  emit: Emit,
  taskId: string,
  userIds: string[],
  from: number,
  now: Date,
) {
  if (userIds.length === 0) return;
  await tx
    .insert(taskAssignees)
    .values(userIds.map((userId, i) => ({ taskId, userId, position: from + i, createdAt: now })));
  for (const userId of userIds) {
    emit({ type: 'task.assigned', entityType: 'task', entityId: taskId, payload: { userId } });
  }
}

/**
 * Takes these people off the task, emitting one `task.unassigned` each, in order. Their timers
 * running on it stop first (`time_entry.stopped`, reason `unassigned`): only assignees track time.
 */
export async function unassign(
  tx: Tx,
  emit: Emit,
  task: Pick<TaskRow, 'id' | 'companyId'>,
  userIds: string[],
  now: Date,
) {
  if (userIds.length === 0) return;
  await stopTimersOnTask(tx, emit, task, now, 'unassigned', userIds);
  await tx
    .delete(taskAssignees)
    .where(and(eq(taskAssignees.taskId, task.id), inArray(taskAssignees.userId, userIds)));
  for (const userId of userIds) {
    emit({ type: 'task.unassigned', entityType: 'task', entityId: task.id, payload: { userId } });
  }
}

/** The id of a project the actor can see, as the database has it; otherwise `not_found`. */
export async function projectIdFor(tx: Db | Tx, actor: Actor, projectId: string): Promise<string> {
  await assertCanSee('project', tx, actor, projectId);
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.companyId, actor.companyId)));
  if (!project) throw new AppError('not_found', 404);
  return project.id;
}

/** Whether `wanted` names `projectId`, ids compared in any case. */
function isSameProject(projectId: string | null, wanted: string): boolean {
  return projectId !== null && wanted.toUpperCase() === projectId.toUpperCase();
}

/**
 * The project a task edit asks for, checked like `projectIdFor`, except that the task's own project
 * sent back unchanged is no change and needs no check: a restricted project hides itself, not the
 * tasks in it (visibility.ts), so whoever edits such a task may keep it there without seeing it.
 * There is no "no project" to ask for: `updateTaskBody` refuses `null`.
 */
async function projectIdAfterEdit(
  tx: Tx,
  actor: Actor,
  currentProjectId: string | null,
  wanted: string | undefined,
): Promise<string | undefined> {
  if (wanted === undefined) return undefined;
  if (isSameProject(currentProjectId, wanted)) return currentProjectId!;
  return projectIdFor(tx, actor, wanted);
}

/**
 * The project of a new task. Every task belongs to a project (owner decision 2026-12-04,
 * docs/features.md "Projeto obrigatório"). The one exception is a task the app makes from a task
 * saved without a project (a board automation's "Criar em outro quadro"), which takes that task's
 * "none" rather than not being made. The project of the task it is made from needs no check, as
 * in `projectIdAfterEdit`: a restricted project hides itself, not its tasks.
 */
async function projectIdOfNewTask(
  tx: Tx,
  actor: Actor,
  wanted: string | null,
  createdFrom: TaskRow | null,
): Promise<string | null> {
  if (wanted === null) {
    if (createdFrom !== null && createdFrom.projectId === null) return null;
    throw new AppError(
      'validation',
      400,
      { issues: [{ path: 'projectId', message: PROJECT_REQUIRED_MESSAGE }] },
      PROJECT_REQUIRED_MESSAGE,
    );
  }
  if (createdFrom !== null && isSameProject(createdFrom.projectId, wanted)) {
    return createdFrom.projectId;
  }
  return projectIdFor(tx, actor, wanted);
}

/**
 * The description a task edit asks for, as it will be stored (images moved to the task), or
 * undefined when there is no change to make. The same content written another way (the editor's
 * markup for an imported description, description-equivalence.ts) is no change: the stored text
 * stays as it is and Registro gets no entry.
 */
async function descriptionAfterEdit(
  tx: Tx,
  ctx: CommandContext,
  row: TaskRow,
  wanted: string | null | undefined,
  emit: Emit,
): Promise<string | null | undefined> {
  if (wanted === undefined) return undefined;
  const description = await materializeDescriptionImages(tx, ctx, row.id, wanted, emit);
  if (sameDescriptionContent(row.description, description)) return undefined;
  return description;
}

/** The id of a task type of the actor's company, as the database has it; otherwise `not_found`. */
export async function typeIdFor(tx: Db | Tx, actor: Actor, typeId: string): Promise<string> {
  const [type] = await tx
    .select({ id: taskTypes.id })
    .from(taskTypes)
    .where(and(eq(taskTypes.id, typeId), eq(taskTypes.companyId, actor.companyId)));
  if (!type) throw new AppError('not_found', 404);
  return type.id;
}

/**
 * The number for a new task: `wanted`, or the one after the last given out in the company.
 * Locks the company's counter row until the transaction ends, so numbers are handed out one at
 * a time. A `wanted` number that a task already has → `conflict`.
 */
export async function takeNumber(tx: Tx, companyId: string, wanted: number | undefined, now: Date) {
  // Makes sure the row is there and locks it. On an existing row this changes nothing, but it
  // waits for whoever holds the row and then holds it.
  await tx
    .insert(taskCounters)
    .values({ companyId, lastNumber: 0, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: taskCounters.companyId });
  const [counter] = await tx
    .select({ lastNumber: taskCounters.lastNumber })
    .from(taskCounters)
    .where(eq(taskCounters.companyId, companyId))
    .for('update');
  if (!counter) throw new Error(`No task counter for company ${companyId}`);

  let lastNumber = counter.lastNumber;
  if (lastNumber === 0) {
    // A counter that never counted: start after the numbers the company already used, if any.
    lastNumber = await highestNumberUsed(tx, companyId);
  }

  let number: number;
  if (wanted === undefined) {
    number = lastNumber + 1;
    if (number > TASK_NUMBER_MAX) throw new Error('The company ran out of task numbers');
  } else {
    if (await isNumberTaken(tx, companyId, wanted)) {
      throw new AppError('conflict', 409, undefined, `Task number #${wanted} is already used`);
    }
    number = wanted;
  }
  if (number > lastNumber || lastNumber !== counter.lastNumber) {
    await tx
      .update(taskCounters)
      .set({ lastNumber: Math.max(number, lastNumber), updatedAt: now })
      .where(eq(taskCounters.companyId, companyId));
  }
  return number;
}

/** The highest task number the company ever used, deleted tasks included (spec §28); 0 if none. */
async function highestNumberUsed(tx: Tx, companyId: string): Promise<number> {
  const [live] = await tx
    .select({ highest: max(tasks.number) })
    .from(tasks)
    .where(eq(tasks.companyId, companyId));
  const [deleted] = await tx
    .select({ highest: max(deletedTasks.number) })
    .from(deletedTasks)
    .where(eq(deletedTasks.companyId, companyId));
  return Math.max(live?.highest ?? 0, deleted?.highest ?? 0);
}

/**
 * Whether a task has the number, or had it and was deleted: a number is never given out twice
 * (spec §28). `takeNumber` asks while holding the counter row, so two creations take turns.
 */
export async function isNumberTaken(tx: Tx, companyId: string, number: number): Promise<boolean> {
  const [live] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.number, number)));
  if (live) return true;
  const [deleted] = await tx
    .select({ taskId: deletedTasks.taskId })
    .from(deletedTasks)
    .where(and(eq(deletedTasks.companyId, companyId), eq(deletedTasks.number, number)));
  return deleted !== undefined;
}

/**
 * Where in a stage a task is to be put: right after the task numbered `after`, or right before
 * the one numbered `before`; with neither, the end of the stage. Returns the positions on both
 * sides of that gap (null: nothing on that side), not counting the task `movingId` itself.
 * Call with the stage row locked.
 *
 * A neighbour the actor cannot see → `not_found`; one that is not in the stage (it was moved
 * away meanwhile), or `after` not before `before` → `conflict`.
 */
export async function gapInStage(
  tx: Tx,
  actor: Actor,
  stageId: string,
  movingId: string | null,
  where: { after?: number | undefined; before?: number | undefined },
): Promise<{ lower: string | null; upper: string | null }> {
  const inStage = and(
    eq(tasks.stageId, stageId),
    movingId === null ? undefined : ne(tasks.id, movingId),
  );
  const neighbour = async (number: number) => {
    const [row] = await tx
      .select({ id: tasks.id, stageId: tasks.stageId, position: tasks.position })
      .from(tasks)
      .where(and(eq(tasks.companyId, actor.companyId), eq(tasks.number, number)))
      .for('share');
    if (!row || !(await canSeeTask(tx, actor, row.id))) throw new AppError('not_found', 404);
    if (row.stageId !== stageId) {
      throw new AppError('conflict', 409, undefined, `Task #${number} is not in that stage`);
    }
    return row.position;
  };
  const nextTo = async (position: string, side: 'above' | 'below') => {
    const [row] = await tx
      .select({ position: tasks.position })
      .from(tasks)
      .where(
        and(
          inStage,
          side === 'above' ? gt(tasks.position, position) : lt(tasks.position, position),
        ),
      )
      .orderBy(side === 'above' ? asc(tasks.position) : desc(tasks.position))
      .limit(1)
      .for('share');
    return row?.position ?? null;
  };

  if (where.after !== undefined) {
    const lower = await neighbour(where.after);
    if (where.before !== undefined && !((await neighbour(where.before)) > lower)) {
      throw new AppError('conflict', 409, undefined, '`after` must come before `before`');
    }
    return { lower, upper: await nextTo(lower, 'above') };
  }
  if (where.before !== undefined) {
    const upper = await neighbour(where.before);
    return { lower: await nextTo(upper, 'below'), upper };
  }
  const [last] = await tx
    .select({ position: tasks.position })
    .from(tasks)
    .where(inStage)
    .orderBy(desc(tasks.position))
    .limit(1)
    .for('share');
  return { lower: last?.position ?? null, upper: null };
}

/** A new chain item, as `task.created` names it. */
type CreatedFollowup = {
  id: string;
  typeId: string;
  maxDurationMinutes: number | null;
  plannedTitle?: string | null;
  plannedAssigneeId?: string | null;
  isOngoing?: boolean;
};

/**
 * The `after` of a `task.created` event for this new task, with its chain (`followups`) when it
 * has one.
 */
export function taskCreatedAfter(task: TaskRow, followups: CreatedFollowup[] = []) {
  return {
    number: task.number,
    boardId: task.boardId,
    stageId: task.stageId,
    position: task.position,
    isClosed: task.isClosed,
    createdBy: task.createdBy,
    title: task.title,
    projectId: task.projectId,
    typeId: task.typeId,
    desiredStartAt: iso(task.desiredStartAt),
    desiredDueAt: iso(task.desiredDueAt),
    isUrgent: task.isUrgent,
    description: task.description,
    createdFromTaskId: task.createdFromTaskId,
    estimateMinutes: task.estimateMinutes,
    isOngoing: task.isOngoing,
    ...(task.mainTaskId === null ? {} : { mainTaskId: task.mainTaskId }),
    ...(followups.length === 0
      ? {}
      : {
          followups: followups.map(chainItemOfEvent),
        }),
  };
}

/**
 * The board and stage a new task goes to, locked as the note at the top says: the board shared,
 * the stage for update. Without `stageId`, the board's first column. Call before locking anything
 * else.
 * Board or stage not visible → `not_found`; a stage of another board → `validation` on `stageId`;
 * a locked board → `board_locked`.
 */
export async function lockTargetStage(
  tx: Tx,
  actor: Actor,
  boardId: string,
  stageId: string | undefined,
): Promise<{ board: { id: string }; stage: { id: string } }> {
  await assertCanSee('board', tx, actor, boardId);
  if (stageId !== undefined) await assertCanSee('stage', tx, actor, stageId);

  const [board] = await tx
    .select({ id: boards.id })
    .from(boards)
    .where(and(eq(boards.id, boardId), eq(boards.companyId, actor.companyId)))
    .for('share');
  if (!board) throw new AppError('not_found', 404);
  assertBoardOpen(await lockStateOf(tx, board.id));

  const [stage] = await tx
    .select({ id: boardStages.id, boardId: boardStages.boardId })
    .from(boardStages)
    .where(
      stageId === undefined
        ? eq(boardStages.boardId, board.id)
        : and(eq(boardStages.id, stageId), eq(boardStages.companyId, actor.companyId)),
    )
    // Without `stageId`: the first stage. That is the Backlog, which stays first; on a board
    // whose Backlog was removed, the first open stage, since open stages come before the done
    // ones and a board always keeps one (`removeStage`, `updateStage` in boards.ts).
    .orderBy(asc(boardStages.position))
    .limit(1)
    .for('update');
  if (!stage) throw new AppError('not_found', 404);
  if (stage.boardId !== board.id) throw invalid('stageId', 'The stage belongs to another board');
  return { board, stage: { id: stage.id } };
}

/**
 * Checks that each follow-up type is a chainable type of the actor's company. The first that is
 * not (or is unknown) → `invalid_followup` (422), with the id in `details.typeId`.
 */
async function assertChainable(tx: Tx, actor: Actor, typeIds: string[]) {
  if (typeIds.length === 0) return;
  const rows = await tx
    .select({ id: taskTypes.id, isChainable: taskTypes.isChainable })
    .from(taskTypes)
    .where(and(eq(taskTypes.companyId, actor.companyId), inArray(taskTypes.id, typeIds)));
  const chainable = new Set(rows.filter((row) => row.isChainable).map((row) => row.id));
  for (const typeId of typeIds) {
    if (!chainable.has(typeId)) throw new AppError('invalid_followup', 422, { typeId });
  }
}

/**
 * `tasks.create`, with `assertAssignees` as the check on who the new task goes to: the governed
 * `assertCanBeAssigned` for people, board-only for board automations (see `createTaskByRule`).
 */
async function runCreateTask(
  tx: Tx,
  ctx: CommandContext,
  input: z.infer<typeof createTaskInput>,
  io: CommandIO,
  assertAssignees: typeof assertCanBeAssigned,
) {
  const { actor } = ctx;
  await assertCanSee('board', tx, actor, input.boardId);
  await assertCan(tx, actor, 'tasks.create');
  if (input.number !== undefined && !(await isAdministrator(tx, actor))) {
    throw new AppError('forbidden', 403, undefined, 'Only admins choose a task number');
  }
  const { board, stage } = await lockTargetStage(tx, actor, input.boardId, input.stageId);

  const createdFrom =
    input.createdFromNumber === undefined
      ? null
      : await visibleTaskByNumber(tx, actor, input.createdFromNumber);
  const projectId = await projectIdOfNewTask(tx, actor, input.projectId, createdFrom);
  const typeId = input.typeId === null ? null : await typeIdFor(tx, actor, input.typeId);
  await assertAssignees(tx, actor, board.id, input.assigneeIds);
  // A chain step's person is checked the same way now, and again when its task is created.
  await assertAssignees(tx, actor, board.id, plannedAssigneesOf(input.followupDetails));
  const boardRule = await chainRuleFor(tx, board.id, typeId);
  // The board's rule for the type, unless the task came with steps of its own or without any.
  const wantsRule = input.applyChainRule ?? input.followups.length === 0;
  const ruleChain = wantsRule ? boardRule : null;
  const refusedRule = !wantsRule && boardRule !== null;
  if (ruleChain === null) {
    await assertChainable(
      tx,
      actor,
      input.followups.map((followup) => followup.typeId),
    );
  }
  const entering = { id: null, typeId, isUrgent: input.isUrgent };
  const { lower, upper } =
    (await organizedEntryGap(tx, stage.id, entering)) ??
    (await gapInStage(tx, actor, stage.id, null, {}));
  const number = await takeNumber(tx, actor.companyId, input.number, ctx.now);

  const task: TaskRow = {
    id: newId(),
    companyId: actor.companyId,
    number,
    title: input.title,
    boardId: board.id,
    stageId: stage.id,
    projectId,
    typeId,
    position: positionBetween(lower, upper),
    enteredStageAt: ctx.now,
    desiredStartAt: toDate(input.desiredStartAt),
    desiredDueAt: toDate(input.desiredDueAt),
    runrunitStartedAt: null,
    runrunitClosedAt: null,
    isUrgent: input.isUrgent,
    isClosed: false,
    createdBy: actor.kind === 'user' ? actor.userId : null,
    description: storedDescription(input.description),
    createdFromTaskId: createdFrom?.id ?? null,
    createdFromTaskNumber: createdFrom?.number ?? null,
    mainTaskId: null,
    estimateMinutes: input.estimateMinutes,
    isOngoing: input.isOngoing,
    // Tarefas encadeadas start on (owner, 2026-12-10; chain-switch.ts).
    isChainEnabled: true,
    followsBoardChainRule: ruleChain !== null || (!refusedRule && input.followups.length === 0),
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  await io.guard(task);

  await tx.insert(tasks).values(task);
  const imageEvents: Parameters<typeof io.emit>[0][] = [];
  const linkedDescription = await materializeDescriptionImages(
    tx,
    ctx,
    task.id,
    task.description,
    (event) => imageEvents.push(event),
  );
  if (linkedDescription !== task.description) {
    task.description = linkedDescription;
    await tx.update(tasks).set({ description: linkedDescription }).where(eq(tasks.id, task.id));
  }
  const steps = withFollowupDetails(ruleChain ?? input.followups, input.followupDetails);
  const followups = await insertChainItems(tx, task, steps, ctx.now);
  io.emit({
    type: 'task.created',
    entityType: 'task',
    entityId: task.id,
    payload: { appliedChainRule: ruleChain !== null, after: taskCreatedAfter(task, followups) },
  });
  await assign(tx, io.emit, task.id, input.assigneeIds, 0, ctx.now);
  imageEvents.forEach(io.emit);
  return task;
}

/**
 * Creates a task at the end of a stage. Input: `{ boardId, stageId?, title, projectId, typeId?,
 * desiredStartAt?, desiredDueAt?, isUrgent?, number?, description?, assigneeIds?,
 * createdFromNumber?, followups?, applyChainRule?, estimateMinutes?, isOngoing? }` (an estimate or
 * ongoing, not both); without `stageId`, the board's first column (its Backlog, while it has one).
 * The task's chain, in order, is what the board's chain rule for its type gives (spec §22), and it
 * follows the rule from then on (chain-rule-follow.ts). Without a rule, or when `followups` are sent
 * without `applyChainRule: true`, the chain is `followups`. `applyChainRule: false` (the form's
 * "Seguir a automação" turned off) leaves the rule out for good. Nothing of the chain is created now
 * (see `followups.create`).
 * For whoever sees the board and has `tasks.create`; `number` only for the Administrador profile
 * and the importer. Guard point `task.create`: the guards get the whole new task (a `TaskRow`).
 *
 * Board, stage, project, type or `createdFromNumber` task not visible → `not_found`; a stage of
 * another board, or no project (`projectIdOfNewTask`) → `validation`; a number already in use →
 * `conflict`; someone who may not be assigned → `invalid_assignee`; without a rule, a `followups`
 * type that does not chain → `invalid_followup`.
 * Emits `task.created` (with the chain in `after.followups` when there is one, and
 * `appliedChainRule` saying whether the rule gave it), then one `task.assigned` per assignee.
 */
export const createTask = defineCommand({
  name: 'tasks.create',
  input: createTaskInput,
  guardPoint: 'task.create',
  run: (tx, ctx, input, io) => runCreateTask(tx, ctx, input, io, assertCanBeAssigned),
});

/**
 * `tasks.create` for a board automation ("Criar em outro quadro"): the same command, but the
 * people it assigns are checked only for being assignable on the board (`invalid_assignee`), never
 * against the saver's Atribuir tarefas. Board rules are not limited by it, and creating never
 * fails over a planned person (board-automation-apply.ts).
 */
export const createTaskByRule = defineCommand({
  name: 'tasks.create',
  input: createTaskInput,
  guardPoint: 'task.create',
  run: (tx, ctx, input, io) => runCreateTask(tx, ctx, input, io, assertAssignableOnBoard),
});

/**
 * The estimate and ongoing flag an edit sets. Runrun.it's "ongoing" task has no time limit, so
 * making a task ongoing clears its estimate, and giving it an estimate ends "ongoing". A field
 * left `undefined` is not changed.
 */
export function estimateAfterEdit(changes: {
  estimateMinutes?: number | null | undefined;
  isOngoing?: boolean | undefined;
}): { estimateMinutes?: number | null | undefined; isOngoing?: boolean | undefined } {
  if (changes.isOngoing === true) return { estimateMinutes: null, isOngoing: true };
  if (typeof changes.estimateMinutes === 'number') {
    return { estimateMinutes: changes.estimateMinutes, isOngoing: false };
  }
  return { estimateMinutes: changes.estimateMinutes, isOngoing: changes.isOngoing };
}

/**
 * Throws `task_finished` (409, `details.fields`: the locked ones it tried) when the edit changes a
 * field a finished task keeps as delivered, or would make it urgent
 * (packages/db/src/editability.ts). Call it with the task row locked, so nobody delivers or
 * reopens it meanwhile.
 */
async function assertContentOpen(tx: Tx, task: TaskRow, changes: Record<string, unknown>) {
  const lockedFields = lockedChangesAmong(changes);
  if (lockedFields.length === 0) return;
  if (!(await isInFinishedStage(tx, task.stageId))) return;
  throw new AppError('task_finished', 409, { fields: lockedFields });
}

/**
 * Edits a task. Input: `{ number, changes: { title?, projectId?, typeId?, desiredStartAt?,
 * desiredDueAt?, isUrgent?, description?, assigneeIds?, estimateMinutes?, isOngoing? } }`; `null`
 * clears a field. An estimate ends "ongoing" and "ongoing" clears the estimate
 * (`estimateAfterEdit`), so a task is never both. A task the
 * actor cannot see, or a new project or type it cannot see → `not_found`. Fields sent with the
 * value they already have are not changes: when nothing is left, nothing is written or emitted.
 *
 * A finished task (in a `done` stage) refuses a change to its title, description, type, project,
 * estimate or dates, and being made urgent, with `task_finished`; it can still lose its urgency,
 * and its assignees still change (editability.ts).
 *
 * `assigneeIds` is the whole new list. Emits `task.updated` for the fields, then one
 * `task.unassigned` per person taken off and one `task.assigned` per person added. People who
 * stay keep their place; new ones go after them, in the order sent. Only the people being added
 * are checked (`invalid_assignee`), so someone who left the board stays on until taken off.
 *
 * A new type on a main task that follows the board's chain rule gives it the steps of the rule for
 * the new type in place of those still to be created (`followRuleOfNewType`, spec §22), emitting
 * `task.chain_set` after `task.updated`. A follow-up task's type change touches no chain.
 */
export const updateTask = defineCommand({
  name: 'tasks.update',
  input: z.strictObject({ number: numberInput, changes: updateTaskBody }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const lock = input.changes.typeId === undefined ? lockVisibleTask : lockVisibleTaskAndRules;
    const row = await lock(tx, actor, input.number);

    const { projectId, typeId, desiredStartAt, desiredDueAt, title, isUrgent, description } =
      input.changes;
    if (description !== undefined)
      await assertDescriptionEditor(tx, actor, row.id, ctx.now, input.changes.editLeaseId);
    // Dates are compared, and go into the event, as ISO strings.
    const current = {
      title: row.title,
      projectId: row.projectId,
      typeId: row.typeId,
      desiredStartAt: iso(row.desiredStartAt),
      desiredDueAt: iso(row.desiredDueAt),
      isUrgent: row.isUrgent,
      description: row.description,
      estimateMinutes: row.estimateMinutes,
      isOngoing: row.isOngoing,
    };
    const currentAssignees = await tx
      .select({ userId: taskAssignees.userId, position: taskAssignees.position })
      .from(taskAssignees)
      .where(eq(taskAssignees.taskId, row.id))
      .orderBy(asc(taskAssignees.position))
      .for('share');
    const assigneeIds = currentAssignees.map((person) => person.userId);
    const version = taskVersion(row, assigneeIds);
    if (input.changes.expectedVersion !== undefined && input.changes.expectedVersion !== version) {
      throw new AppError('conflict', 409, { current: { ...current, assigneeIds, version } });
    }
    const { before, after, changed } = changedFields(current, {
      ...estimateAfterEdit(input.changes),
      title,
      isUrgent,
      description: await descriptionAfterEdit(tx, ctx, row, description, io.emit),
      projectId: await projectIdAfterEdit(tx, actor, row.projectId, projectId),
      typeId: typeId == null ? typeId : await typeIdFor(tx, actor, typeId),
      desiredStartAt: desiredStartAt == null ? desiredStartAt : iso(new Date(desiredStartAt)),
      desiredDueAt: desiredDueAt == null ? desiredDueAt : iso(new Date(desiredDueAt)),
    });

    await assertContentOpen(tx, row, after);

    const wanted = input.changes.assigneeIds;
    const assigned = wanted === undefined ? [] : currentAssignees;
    const staying = new Set(wanted);
    const removed = wanted === undefined ? [] : assigned.filter((a) => !staying.has(a.userId));
    const already = new Set(assigned.map((a) => a.userId));
    const added = wanted === undefined ? [] : wanted.filter((userId) => !already.has(userId));
    if (!changed && removed.length === 0 && added.length === 0) return row;
    await assertCanBeAssigned(tx, actor, row.boardId, added);
    await assertMayAssign(
      tx,
      actor,
      removed.map((person) => person.userId),
    );

    const { desiredStartAt: startsAt, desiredDueAt: dueAt, ...plain } = after;
    const set = {
      ...plain,
      ...(startsAt === undefined ? {} : { desiredStartAt: toDate(startsAt) }),
      ...(dueAt === undefined ? {} : { desiredDueAt: toDate(dueAt) }),
      updatedAt: ctx.now,
    };
    await tx.update(tasks).set(set).where(eq(tasks.id, row.id));
    if (changed) {
      io.emit({
        type: 'task.updated',
        entityType: 'task',
        entityId: row.id,
        payload: { before, after },
      });
    }
    if (after.typeId !== undefined && row.mainTaskId === null) {
      const main = { ...row, typeId: after.typeId };
      await followRuleOfNewType(tx, io.emit, main, row.typeId, ctx.now);
    }
    const removedIds = removed.map((a) => a.userId);
    await unassign(tx, io.emit, row, removedIds, ctx.now);
    await assign(tx, io.emit, row.id, added, nextAssigneePosition(assigned), ctx.now);
    return { ...row, ...set } as TaskRow;
  },
});

/**
 * `task.reopened` for a move out of a `done` stage into one that is not: from and to which stage,
 * when the task had been finished, and the reason the person gave (null when they skipped it).
 */
function emitReopened(
  emit: Emit,
  subject: TaskMoveSubject,
  finishedAt: Date,
  reopenReason: ReopenReasonInput | undefined,
) {
  const note = reopenReason?.note ?? '';
  emit({
    type: 'task.reopened',
    entityType: 'task',
    entityId: subject.task.id,
    payload: {
      fromStageId: subject.fromStageId,
      toStageId: subject.toStageId,
      finishedAt: finishedAt.toISOString(),
      reason: reopenReason?.choice ?? null,
      note: note === '' ? null : note,
    },
  });
}

/**
 * Moves a task to any stage of its board, forwards or backwards, or to another place in its own
 * stage. Input: `{ number, stageId, after?, before?, boardId? }` (`after` / `before` are task
 * numbers; see `gapInStage`). With `boardId` (the bulk "Alterar etapa e quadro", spec §27) the
 * stage is one of that board, which may be another board the actor sees: the task goes there with
 * its assignees and project as they are, and follows that board's chain rule for its type, if any. Guard point `task.move`: the guards get a
 * `TaskMoveSubject`. Emits `task.moved` `{ fromStageId, toStageId, fromPosition, toPosition }`,
 * plus `{ fromBoardId, toBoardId }` when the board changes; a move to where the task already is
 * writes and emits nothing. A move that reopens a finished task (out of a `done` stage into one
 * that is not; needs `tasks.reopen`) then emits `task.reopened` with `reopenReason`, which any
 * other move ignores.
 *
 * Regras de colunas (column-rules.ts): a task entering a column whose rules it does not meet →
 * `column_requirements_unmet`, unless `overrideColumnRules` (then `forbidden` without "Mover
 * tarefas sem cumprir os requisitos"); an override that went past a rule emits
 * `task.column_rules_bypassed` after `task.moved`. Every way into a column comes through here.
 *
 * Returns the task and `nextFollowup`: when the move delivered the task (into a `done` stage that
 * is not aborted, from one that is not `done`; see `offersNextFollowup`), the chain item that
 * comes next after it if still to be created, else null. A main task delivered again after a
 * reopen, whose latest round's first follow-up exists, first gets a new round of its chain
 * (`startRoundIfDue`, emitting `task.chain_round_started`), and that round's first step is offered.
 * The move never creates it: the person is asked, and `followups.create` does it.
 * `hasEnteredStage`: the task entered another column, so that column's board rules may ask the
 * person to create their tasks (board-automation-offers.ts).
 *
 * Task, board, stage or neighbour not visible → `not_found`; a stage of another board than the
 * task's (or than `boardId`), or the task as its own neighbour → `validation`; a neighbour that is
 * not in the stage → `conflict`.
 */
export const moveTask = defineCommand({
  name: 'tasks.move',
  input: moveTaskBody.extend({ number: numberInput }),
  guardPoint: 'task.move',
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const found = await visibleTaskByNumber(tx, actor, input.number);
    await assertCanWriteTask(tx, actor, found);
    // Stages are the board's: a follower with "pode editar" still does not move the task.
    await assertSeesBoardOfTask(tx, actor, found.id);
    if (input.boardId !== undefined) await assertCanSee('board', tx, actor, input.boardId);
    if (!(await canSee('stage', tx, actor, input.stageId))) throw new AppError('not_found', 404);
    for (const path of ['after', 'before'] as const) {
      if (input[path] === found.number) {
        throw invalid(path, 'A task cannot be placed next to itself');
      }
    }

    // The target board (when moving to another one), the stage, then the task: see the note on
    // locks at the top. The board row is shared-locked so it cannot be locked meanwhile.
    const sourceLock = await lockStateOf(tx, found.boardId);
    const [targetBoard] =
      input.boardId === undefined
        ? []
        : await tx
            .select({ id: boards.id })
            .from(boards)
            .where(and(eq(boards.id, input.boardId), eq(boards.companyId, actor.companyId)))
            .for('share');
    const targetLock = targetBoard ? await lockStateOf(tx, targetBoard.id) : undefined;
    const [stage] = await tx
      .select({
        id: boardStages.id,
        boardId: boardStages.boardId,
        timeBehaviour: boardStages.timeBehaviour,
        isAborted: boardStages.isAborted,
      })
      .from(boardStages)
      .where(and(eq(boardStages.id, input.stageId), eq(boardStages.companyId, actor.companyId)))
      .for('update');
    const [task] = await tx.select().from(tasks).where(eq(tasks.id, found.id)).for('update');
    if (!stage || !task) throw new AppError('not_found', 404);
    if (task.boardId !== found.boardId)
      throw new AppError('conflict', 409, undefined, 'The task changed boards during this move');
    const toBoardId = input.boardId ?? task.boardId;
    if (stage.boardId !== toBoardId) {
      throw invalid('stageId', 'The stage belongs to another board');
    }
    // Moving within a locked board is working on what is there; moving into it is not.
    if (targetLock && toBoardId !== task.boardId) assertBoardOpen(targetLock);

    // Into an automatic column, the task goes to its place in the board's order, not the drop spot.
    const isEntering = task.stageId !== stage.id;
    const { lower, upper } =
      (isEntering ? await organizedEntryGap(tx, stage.id, task) : null) ??
      (await gapInStage(tx, actor, stage.id, task.id, input));
    const alreadyThere =
      task.stageId === stage.id &&
      (lower === null || lower < task.position) &&
      (upper === null || task.position < upper);
    const toPosition = alreadyThere ? task.position : positionBetween(lower, upper);

    const [from] = await tx
      .select({ timeBehaviour: boardStages.timeBehaviour, isAborted: boardStages.isAborted })
      .from(boardStages)
      .where(eq(boardStages.id, task.stageId));
    // Out of a done stage into an open one is reopening a delivered task (spec §23).
    const isReopen = from?.timeBehaviour === 'done' && stage.timeBehaviour !== 'done';
    if (isReopen) {
      await assertCanReopenTask(tx, actor, task.id);
      if (toBoardId === task.boardId && (sourceLock.isLocked || sourceLock.teamIsLocked))
        throw new AppError('board_locked', 422, { reason: 'reopen_requires_open_board' });
    }

    // Regras de colunas: only when the task enters the column, not when it is reordered there.
    const bypassedRules =
      task.stageId === stage.id
        ? []
        : await checkColumnRules(tx, actor, task, stage, input.overrideColumnRules === true);

    const subject: TaskMoveSubject = {
      task,
      fromBoardId: task.boardId,
      toBoardId,
      fromStageId: task.stageId,
      toStageId: stage.id,
      fromPosition: task.position,
      toPosition,
    };
    await io.guard(subject);
    const none: NextFollowupResponse | null = null;
    if (alreadyThere) return { task, nextFollowup: none, hasEnteredStage: false };

    // Reordering within the stage keeps the time it entered it (a delivery stays dated).
    const enteredStageAt = task.stageId === stage.id ? task.enteredStageAt : ctx.now;
    const moved = { boardId: toBoardId, stageId: stage.id, position: toPosition, enteredStageAt };
    await tx
      .update(tasks)
      .set({ ...moved, updatedAt: ctx.now })
      .where(eq(tasks.id, task.id));
    const boardChange =
      subject.fromBoardId === subject.toBoardId
        ? {}
        : { fromBoardId: subject.fromBoardId, toBoardId: subject.toBoardId };
    io.emit({
      type: 'task.moved',
      entityType: 'task',
      entityId: task.id,
      payload: {
        fromStageId: subject.fromStageId,
        toStageId: subject.toStageId,
        fromPosition: subject.fromPosition,
        toPosition: subject.toPosition,
        ...boardChange,
      },
    });
    if (isReopen) emitReopened(io.emit, subject, task.enteredStageAt, input.reopenReason);
    emitBypassed(io.emit, task.id, stage.id, bypassedRules);
    const stopsTimers = stage.timeBehaviour === 'paused' || stage.timeBehaviour === 'done';
    if (stopsTimers && subject.fromStageId !== subject.toStageId) {
      await stopTimersOnTask(tx, io.emit, task, ctx.now, 'stage');
    }
    const movedTask = { ...task, ...moved };
    if (subject.fromBoardId !== subject.toBoardId) {
      await followRuleOfNewBoard(tx, io.emit, movedTask, subject.fromBoardId, ctx.now);
    } else if (isReopen) {
      await followRuleOfReopened(tx, io.emit, movedTask, ctx.now);
    }
    const isDelivery = offersNextFollowup(from, stage);
    // Delivered again after a reopen: a new round of the chain may be due (spec §22).
    if (isDelivery) {
      await startRoundIfDue(tx, io.emit, task, ctx.now, (steps) =>
        roundStepsUnderRule(tx, movedTask, steps),
      );
    }
    return {
      task: { ...movedTask, updatedAt: ctx.now },
      nextFollowup: isDelivery ? await nextFollowupAfter(tx, task) : none,
      // Entering a column may fire its board rules, which ask the mover first (2026-12-10).
      hasEnteredStage: subject.fromStageId !== subject.toStageId,
    };
  },
});
