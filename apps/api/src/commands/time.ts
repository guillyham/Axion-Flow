// Time records (spec §15, §19, §24; plan 2026-11-29-time-tracking.md): the play/pause timer and
// the time people add or remove by hand (Ajustar).
//
// - Only a person runs a timer, and only their own: every timer command acts on the actor's own
//   entries. Play needs a task the person sees (404 otherwise) that they are assigned to, or that
//   nobody is assigned to (`canTrackTime`); a delivered task cannot be played.
// - Play first makes the stage moves of the Play rule (§19, play.ts): the task played goes to its
//   board's working stage, the one the person was counting on to its paused stage. They are
//   ordinary `tasks.move` runs inside this command, guarded at `task.move`.
// - One counting task per person (§15): play while another task counts stops that one and starts
//   this one at the same `ctx.now`, in one transaction. The unique key on
//   `time_entries.running_user_id` refuses a second running timer whatever happens; the person's
//   row is locked first so two plays at once run one after the other.
// - A stopped stretch is split at each midnight of the company's time zone (§15), one row per day
//   (timers.ts).
// - Manual time needs `time.adjust_own` on one's own entries and an administrator for anyone
//   else's, and can never take a person's time on a task below zero for a day (§24); what a timer
//   still running has counted is part of that time. Timer and imported time are changed only by adding manual time, so they stay as they were recorded.
//
// Locks, in the order of bus.ts: the moves' stages and tasks (2, 3), the task, then the person's
// row (7), then their entries. The task lock also serializes personal-rule tag writes.
import {
  assertCanSee,
  boardStages,
  taskAssignees,
  tasks,
  timeEntries,
  users,
  type Tx,
} from '@rr/db';
import {
  addTimeEntryBody,
  AppError,
  canTrackTime,
  idInput,
  localDate,
  newId,
  updateTimeEntryBody,
  type Actor,
} from '@rr/shared';
import { and, eq, ne, sum } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { assertAdministrator, assertCan } from './permissions.js';
import { putFirstInMyPriorities } from './task-priorities.js';
import { assignIfNobodyIs, movePausedTask, moveToWorkingStage, tasksToPause } from './play.js';
import { assertSeesBoardOfTask, numberInput, visibleTaskByNumber, type TaskRow } from './tasks.js';
import { companyTimeZone, countedByRunningTimer, stopTimer, type TimeEntryRow } from './timers.js';
import { assertPastOrToday } from './time-days.js';

/** The person behind the actor; tokens and our own code have no timer (`forbidden`). */
function personOf(actor: Actor): string {
  if (actor.kind !== 'user' || actor.userId === null) throw new AppError('forbidden', 403);
  return actor.userId;
}

/** Locks the person's row, so their timer commands run one after the other. */
async function lockPerson(tx: Tx, companyId: string, userId: string): Promise<void> {
  // Bots are not people: time is never theirs, as they are never assigned (docs/integrations.md).
  const [row] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.companyId, companyId), eq(users.isBot, false)))
    .for('update');
  if (!row) throw new AppError('not_found', 404);
}

/** The visible task, if the actor sees its board too: a follower only reads its time. */
async function taskForTime(tx: Tx, actor: Actor, number: number): Promise<TaskRow> {
  const task = await visibleTaskByNumber(tx, actor, number);
  await assertSeesBoardOfTask(tx, actor, task.id);
  return task;
}

/** Play/pause can change tags through personal rules: lock for update before locking the person. */
async function lockedTaskForTime(tx: Tx, actor: Actor, number: number): Promise<TaskRow> {
  const found = await taskForTime(tx, actor, number);
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, found.id)).for('update');
  if (!task) throw new AppError('not_found', 404);
  return task;
}

async function runningEntryOf(tx: Tx, userId: string): Promise<TimeEntryRow | undefined> {
  const [entry] = await tx
    .select()
    .from(timeEntries)
    .where(eq(timeEntries.runningUserId, userId))
    .for('update');
  return entry;
}

async function assertCanTrackTime(tx: Tx, task: TaskRow, userId: string): Promise<void> {
  const assignees = await tx
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, task.id));
  const assigneeIds = assignees.map((assignee) => assignee.userId);
  if (!canTrackTime(assigneeIds, userId)) throw new AppError('cannot_track_time', 422);
}

async function assertNotDelivered(tx: Tx, task: TaskRow): Promise<void> {
  const [stage] = await tx
    .select({ timeBehaviour: boardStages.timeBehaviour })
    .from(boardStages)
    .where(eq(boardStages.id, task.stageId));
  if (stage?.timeBehaviour === 'done') throw new AppError('already_delivered', 409);
}

const timerInput = z.strictObject({ number: numberInput });

/** Play may move the task into a column with rules (Regras de colunas): the same override. */
const startTimerInput = timerInput.extend({ overrideColumnRules: z.boolean().optional() });

async function taskById(tx: Tx, taskId: string): Promise<TaskRow | undefined> {
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
  return task;
}

/** The person's running entry, read without a lock: which task the Play rule may pause. */
async function runningEntryNow(tx: Tx, userId: string): Promise<TimeEntryRow | undefined> {
  const [entry] = await tx.select().from(timeEntries).where(eq(timeEntries.runningUserId, userId));
  return entry;
}

/**
 * Play (spec §15, §19). Input `{ number }`. Moves the task to its board's working stage when it is
 * not counting, assigns the person when nobody is, and moves the person's previously counting
 * task, and any they paused in a counting stage, to its paused stage (play.ts); then starts the
 * actor's timer on the task; a timer still running on another task stops at the same moment
 * (`reason: 'switched'`, naming this task). Play on the task already counting changes nothing.
 * Emits `task.moved` per move, `task.assigned`, `time_entry.stopped` (when one ran), then
 * `time_entry.started`; returns `stopped`, the entry play stopped, if any.
 * Hidden task → `not_found`; assigned only to others → `cannot_track_time`; delivered →
 * `already_delivered`; not a person → `forbidden`; a working column whose rules the task does not
 * meet → `column_requirements_unmet` (nothing starts), unless `overrideColumnRules` (see
 * `tasks.move`).
 */
export const startTimer = defineCommand({
  name: 'time.start',
  input: startTimerInput,
  guardPoint: 'task.move',
  guardsOnlySometimes: true,
  async run(tx, ctx, { number, overrideColumnRules }, io) {
    const userId = personOf(ctx.actor);
    const played = await taskForTime(tx, ctx.actor, number);
    await assertCanTrackTime(tx, played, userId);
    await assertNotDelivered(tx, played);
    const before = await runningEntryNow(tx, userId);
    if (before?.taskId === played.id) return { entry: before, task: played, stopped: null };

    await moveToWorkingStage(tx, ctx, io, played, overrideColumnRules === true);
    await assignIfNobodyIs(tx, ctx, io, played, userId);
    const counting = before ? await taskById(tx, before.taskId) : undefined;
    const leaving = await tasksToPause(tx, ctx, userId, played, counting);

    const task = await lockedTaskForTime(tx, ctx.actor, number);
    await lockPerson(tx, task.companyId, userId);
    const running = await runningEntryOf(tx, userId);
    if (running?.taskId === task.id) return { entry: running, task, stopped: null };

    const timeZone = await companyTimeZone(tx, task.companyId);
    let stopped: TimeEntryRow | null = null;
    if (running) {
      const switchedTo = { taskId: task.id, number: task.number };
      const pieces = await stopTimer(
        tx,
        io.emit,
        running,
        ctx.now,
        'switched',
        timeZone,
        switchedTo,
      );
      stopped = pieces[0]!;
    }
    // Their stages and rows are locked since `tasksToPause`: each still is where it was read.
    for (const left of leaving) await movePausedTask(tx, ctx, io, left.task, left.pausedStageId);

    const entry: TimeEntryRow = {
      id: newId(),
      companyId: task.companyId,
      taskId: task.id,
      userId,
      source: 'timer',
      startedAt: ctx.now,
      endedAt: null,
      workedOn: localDate(ctx.now, timeZone),
      durationSeconds: 0,
      stageId: task.stageId,
      note: null,
      runningUserId: userId,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    const { runningUserId: _, ...row } = entry;
    await tx.insert(timeEntries).values(row);
    io.emit({
      type: 'time_entry.started',
      entityType: 'time_entry',
      entityId: entry.id,
      payload: {
        after: {
          taskId: task.id,
          userId,
          startedAt: ctx.now.toISOString(),
          workedOn: entry.workedOn,
          stageId: task.stageId,
        },
      },
    });
    // "Fica em primeiro": the played task becomes the person's first priority (owner, 2026-12-10).
    // After the play's own events, so the move, the assignment and the start stay side by side.
    await putFirstInMyPriorities(tx, ctx, io, task.number);
    return { entry, task, stopped };
  },
});

/**
 * Pause. Input `{ number }`. Stops the actor's own timer on the task, if it runs there; anyone
 * else's is never touched. Returns the pieces it was saved as (none when nothing ran).
 * Hidden task → `not_found`; not a person → `forbidden`.
 */
export const pauseTimer = defineCommand({
  name: 'time.pause',
  input: timerInput,
  async run(tx, ctx, { number }, io) {
    const userId = personOf(ctx.actor);
    const task = await lockedTaskForTime(tx, ctx.actor, number);
    await lockPerson(tx, task.companyId, userId);

    const running = await runningEntryOf(tx, userId);
    if (running?.taskId !== task.id) return { task, pieces: [] as TimeEntryRow[] };
    const timeZone = await companyTimeZone(tx, task.companyId);
    const pieces = await stopTimer(tx, io.emit, running, ctx.now, 'paused', timeZone);
    return { task, pieces };
  },
});

/**
 * `time.adjust_own` for one's own entries; anyone else's only for an administrator (§23). Someone
 * else's person out of the actor's sight is not found first (§11).
 */
async function assertCanAdjust(tx: Tx, actor: Actor, userId: string): Promise<void> {
  const isOwn = actor.kind === 'user' && actor.userId?.toUpperCase() === userId.toUpperCase();
  if (isOwn) return assertCan(tx, actor, 'time.adjust_own');
  await assertCanSee('user', tx, actor, userId);
  await assertAdministrator(tx, actor, 'Only an administrator adjusts someone else’s hours');
}

/**
 * Throws `time_below_zero` unless the person's time on the task that day stays at zero or more
 * once `deltaSeconds` is added (spec §24), counting a timer still running up to `now`: its time
 * could not be subtracted otherwise (bug 2026-12-16, task 64319). `leavingOut`: an entry being
 * changed or deleted.
 */
async function assertStaysAtOrAboveZero(
  tx: Tx,
  entry: Pick<TimeEntryRow, 'companyId' | 'taskId' | 'userId' | 'workedOn'>,
  now: Date,
  deltaSeconds: number,
  leavingOut?: string,
): Promise<void> {
  if (deltaSeconds >= 0 && leavingOut === undefined) return;
  const conditions = [
    eq(timeEntries.taskId, entry.taskId),
    eq(timeEntries.userId, entry.userId),
    eq(timeEntries.workedOn, entry.workedOn),
  ];
  if (leavingOut !== undefined) conditions.push(ne(timeEntries.id, leavingOut));
  const [day] = await tx
    .select({ seconds: sum(timeEntries.durationSeconds).mapWith(Number) })
    .from(timeEntries)
    .where(and(...conditions));
  const recordedSeconds = (day?.seconds ?? 0) + deltaSeconds;
  if (recordedSeconds >= 0) return;
  const runningSeconds = await countedByRunningTimer(tx, entry, now);
  if (recordedSeconds + runningSeconds < 0) throw new AppError('time_below_zero', 422);
}

/**
 * The stage manual time belongs to: the one asked for, which must be of the task's board
 * (otherwise a validation error on `stageId`); the task's own stage when none was named; none
 * for `null`.
 */
async function stageForTime(
  tx: Tx,
  task: TaskRow,
  stageId: string | null | undefined,
): Promise<string | null> {
  if (stageId === undefined) return task.stageId;
  if (stageId === null) return null;
  const [stage] = await tx
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(eq(boardStages.id, stageId), eq(boardStages.boardId, task.boardId)));
  if (!stage) {
    throw new AppError('validation', 400, {
      issues: [{ path: 'stageId', message: 'Not a stage of the task’s board' }],
    });
  }
  return stage.id;
}

/**
 * Ajustar (spec §24): adds time to (or, negative, removes it from) a person's day on a task.
 * Input: `{ number, workedOn, durationSeconds, note?, userId?, stageId? }`; without `userId`, the
 * actor's own; without `stageId`, the stage the task is in now (`null`: none). Emits
 * `time_entry.added`. Hidden task → `not_found`; someone not of the company → `not_found`;
 * missing permission → `forbidden`; below zero → `time_below_zero`.
 */
export const addTimeEntry = defineCommand({
  name: 'time.add',
  input: addTimeEntryBody.extend({ number: numberInput }),
  async run(tx, ctx, input, io) {
    const task = await taskForTime(tx, ctx.actor, input.number);
    await assertPastOrToday(tx, task.companyId, input.workedOn, ctx.now);
    const userId = input.userId ?? personOf(ctx.actor);
    await assertCanAdjust(tx, ctx.actor, userId);
    await lockPerson(tx, task.companyId, userId);
    const stageId = await stageForTime(tx, task, input.stageId);
    const entry: TimeEntryRow = {
      id: newId(),
      companyId: task.companyId,
      taskId: task.id,
      userId,
      source: 'manual',
      startedAt: null,
      endedAt: null,
      workedOn: input.workedOn,
      durationSeconds: input.durationSeconds,
      stageId,
      note: input.note || null,
      runningUserId: null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await assertStaysAtOrAboveZero(tx, entry, ctx.now, entry.durationSeconds);

    const { runningUserId: _, ...row } = entry;
    await tx.insert(timeEntries).values(row);
    io.emit({
      type: 'time_entry.added',
      entityType: 'time_entry',
      entityId: entry.id,
      payload: {
        after: {
          taskId: task.id,
          userId,
          source: 'manual',
          workedOn: entry.workedOn,
          durationSeconds: entry.durationSeconds,
          note: entry.note,
          stageId,
        },
      },
    });
    return { entry, task };
  },
});

/**
 * The manual entry with that id, locked, on a task the actor sees, for an actor who may adjust
 * its person's time. Hidden or missing → `not_found`; timer or imported time → `not_manual_entry`.
 */
async function lockManualEntry(tx: Tx, actor: Actor, id: string) {
  const [found] = await tx
    .select({ entry: timeEntries, number: tasks.number })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .where(and(eq(timeEntries.id, id), eq(timeEntries.companyId, actor.companyId)));
  if (!found) throw new AppError('not_found', 404);
  const task = await taskForTime(tx, actor, found.number);
  if (found.entry.source !== 'manual') throw new AppError('not_manual_entry', 422);
  await assertCanAdjust(tx, actor, found.entry.userId);
  await lockPerson(tx, task.companyId, found.entry.userId);
  const [entry] = await tx.select().from(timeEntries).where(eq(timeEntries.id, id)).for('update');
  if (!entry) throw new AppError('not_found', 404);
  return { entry, task };
}

/**
 * Changes a manual entry's day, duration or note. Input `{ id, workedOn?, durationSeconds?,
 * note? }`. Emits `time_entry.updated` with only what changed; nothing changed, nothing emitted.
 */
export const updateTimeEntry = defineCommand({
  name: 'time.update',
  input: z.strictObject({ id: idInput, changes: updateTimeEntryBody }),
  async run(tx, ctx, { id, changes }, io) {
    const { entry, task } = await lockManualEntry(tx, ctx.actor, id);
    if (changes.workedOn !== undefined)
      await assertPastOrToday(tx, task.companyId, changes.workedOn, ctx.now);
    const after = {
      workedOn: changes.workedOn ?? entry.workedOn,
      durationSeconds: changes.durationSeconds ?? entry.durationSeconds,
      note: changes.note === undefined ? entry.note : changes.note || null,
    };
    const changedBefore: Record<string, unknown> = {};
    const changedAfter: Record<string, unknown> = {};
    for (const field of ['workedOn', 'durationSeconds', 'note'] as const) {
      if (after[field] === entry[field]) continue;
      changedBefore[field] = entry[field];
      changedAfter[field] = after[field];
    }
    if (Object.keys(changedAfter).length === 0) return { entry, task };

    await assertStaysAtOrAboveZero(
      tx,
      { ...entry, workedOn: after.workedOn },
      ctx.now,
      after.durationSeconds,
      entry.id,
    );
    // The day the entry leaves must not go below zero either.
    if (after.workedOn !== entry.workedOn)
      await assertStaysAtOrAboveZero(tx, entry, ctx.now, 0, entry.id);

    await tx
      .update(timeEntries)
      .set({ ...after, updatedAt: ctx.now })
      .where(eq(timeEntries.id, entry.id));
    io.emit({
      type: 'time_entry.updated',
      entityType: 'time_entry',
      entityId: entry.id,
      payload: {
        taskId: entry.taskId,
        userId: entry.userId,
        before: changedBefore,
        after: changedAfter,
      },
    });
    return { entry: { ...entry, ...after, updatedAt: ctx.now }, task };
  },
});

/** Deletes a manual entry. Input `{ id }`. Emits `time_entry.deleted` with what it was. */
export const deleteTimeEntry = defineCommand({
  name: 'time.delete',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, { id }, io): Promise<void> {
    const { entry } = await lockManualEntry(tx, ctx.actor, id);
    await assertStaysAtOrAboveZero(tx, entry, ctx.now, 0, entry.id);
    await tx.delete(timeEntries).where(eq(timeEntries.id, entry.id));
    io.emit({
      type: 'time_entry.deleted',
      entityType: 'time_entry',
      entityId: entry.id,
      payload: {
        taskId: entry.taskId,
        userId: entry.userId,
        before: { workedOn: entry.workedOn, durationSeconds: entry.durationSeconds },
      },
    });
  },
});
