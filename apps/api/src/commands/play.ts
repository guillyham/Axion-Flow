// The stage moves of the Play rule (spec §19, "Play", on for every board): what `time.start` does
// to stages before it starts the timer, inside the same transaction.
//
// 1. Play on a task in a `not_counting` or `paused` stage moves it to the board's working stage,
//    its first `counting` stage by position (boards have no "default working stage" column yet).
//    A board with no counting stage keeps the task where it is: the timer still starts. A working
//    stage whose column rules the task does not meet refuses the play, as any move into it.
// 2. The person's task that was counting stops (`switched`, naming the task played instead) and
//    moves to its board's paused stage, its first `paused` stage. So does a task the person paused
//    earlier and left in its counting stage: a pause alone moves nothing, the next play does
//    (owner, 2026-12-11), so one task at a time says what they are working on. It stays where it is
//    when it is not in a counting stage, when its board has no paused stage, when someone else's
//    timer still runs on it (the move would stop theirs too), when the person may not move tasks
//    there, or when it does not meet the paused column's rules.
//
// 3. Play on a task nobody is assigned to assigns the person (`task.assigned`): their time counts
//    on it, so it is theirs. Play on a task assigned only to others is refused before this
//    (`cannot_track_time`).
//
// Both moves go through `tasks.move` itself, so they are ordinary moves: the same permissions,
// guard rules, locks (stage, then task) and `task.moved` events; the paused stage stops the timer
// as any move into it does (point 3).
import { boardStages, taskAssignees, tasks, timeEntries, type Tx } from '@rr/db';
import { AppError } from '@rr/shared';
import { and, asc, eq, exists, gte, inArray, isNotNull, ne } from 'drizzle-orm';
import type { CommandContext, CommandIO } from './bus.js';
import { unmetColumnRules } from './column-rules.js';
import {
  assertAssignableOnBoard,
  assertCanWriteTask,
  assertSeesBoardOfTask,
  assign,
  assigneesOf,
  moveTask,
  visibleTaskByNumber,
  type TaskRow,
} from './tasks.js';

type StageBehaviour = 'not_counting' | 'counting' | 'paused' | 'done';

async function behaviourOf(tx: Tx, stageId: string): Promise<StageBehaviour | undefined> {
  const [stage] = await tx
    .select({ timeBehaviour: boardStages.timeBehaviour })
    .from(boardStages)
    .where(eq(boardStages.id, stageId));
  return stage?.timeBehaviour as StageBehaviour | undefined;
}

/** The board's first stage with this time behaviour, by position; undefined when it has none. */
async function firstStageOf(
  tx: Tx,
  boardId: string,
  behaviour: StageBehaviour,
): Promise<string | undefined> {
  const [stage] = await tx
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(eq(boardStages.boardId, boardId), eq(boardStages.timeBehaviour, behaviour)))
    .orderBy(asc(boardStages.position))
    .limit(1);
  return stage?.id;
}

/** Point 1: the task played moves to its board's working stage, when it is not counting. */
export async function moveToWorkingStage(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  task: TaskRow,
  overrideColumnRules: boolean,
): Promise<void> {
  const behaviour = await behaviourOf(tx, task.stageId);
  if (behaviour !== 'not_counting' && behaviour !== 'paused') return;
  const workingStageId = await firstStageOf(tx, task.boardId, 'counting');
  if (workingStageId === undefined) return;
  const move = { number: task.number, stageId: workingStageId, overrideColumnRules };
  await moveTask.run(tx, ctx, move, io);
}

/**
 * Whether anyone but `userId` has a timer running on the task. Asked of `running_user_id`: hours
 * typed by hand or imported have no end either, and nobody is working on those.
 */
async function othersCountOn(tx: Tx, taskId: string, userId: string): Promise<boolean> {
  const [other] = await tx
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.taskId, taskId),
        isNotNull(timeEntries.runningUserId),
        ne(timeEntries.userId, userId),
      ),
    )
    .limit(1);
  return other !== undefined;
}

/** The tasks now in a counting stage of any board: few, however many tasks there are in all. */
async function taskIdsInCountingStages(tx: Tx): Promise<string[]> {
  const stages = await tx
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(eq(boardStages.timeBehaviour, 'counting'));
  const stageIds = stages.map((stage) => stage.id);
  const rows = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(inArray(tasks.stageId, stageIds));
  return rows.map((row) => row.id);
}

/**
 * The person's own tasks they paused and left in a counting stage: their timer ran on it since it
 * entered that stage. A task dragged there afterwards was put there on purpose, so it is not one.
 *
 * Asked in steps, the counting stages first. As one query PostgreSQL started from every task the
 * person was ever assigned to: 0.4 s on each play for somebody with 25,000 (2026-12-11).
 */
async function tasksPausedInCountingStage(
  tx: Tx,
  userId: string,
  playedTaskId: string,
): Promise<TaskRow[]> {
  const countingIds = await taskIdsInCountingStages(tx);
  const assignedToThem = tx
    .select({ id: taskAssignees.taskId })
    .from(taskAssignees)
    .where(and(eq(taskAssignees.taskId, tasks.id), eq(taskAssignees.userId, userId)));
  const timedSinceItEntered = tx
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.taskId, tasks.id),
        eq(timeEntries.userId, userId),
        eq(timeEntries.source, 'timer'),
        gte(timeEntries.endedAt, tasks.enteredStageAt),
      ),
    );
  return (
    tx
      .select()
      .from(tasks)
      .where(
        and(
          inArray(tasks.id, countingIds),
          ne(tasks.id, playedTaskId),
          exists(assignedToThem),
          exists(timedSinceItEntered),
        ),
      )
      // One order for everybody, so two plays at once lock their tasks the same way round.
      .orderBy(asc(tasks.boardId), asc(tasks.id))
  );
}

/** Whether the actor may move the task at all; a refusal here only skips the pause move. */
async function mayMove(tx: Tx, ctx: CommandContext, task: TaskRow): Promise<boolean> {
  try {
    await visibleTaskByNumber(tx, ctx.actor, task.number);
    await assertCanWriteTask(tx, ctx.actor, task);
    await assertSeesBoardOfTask(tx, ctx.actor, task.id);
    return true;
  } catch (error) {
    if (error instanceof AppError) return false;
    throw error;
  }
}

/**
 * Point 2, first half: whether a task the person was working on goes to its board's paused
 * stage, and which. When it does, that stage and the task are locked here (stage, then task, as
 * `tasks.move` takes them), so `time.start` can stop the timer itself, naming the task played
 * instead, before `movePausedTask` makes the move. Null: the task stays where it is.
 */
async function pausedStageFor(
  tx: Tx,
  ctx: CommandContext,
  task: TaskRow,
  userId: string,
): Promise<string | null> {
  if ((await behaviourOf(tx, task.stageId)) !== 'counting') return null;
  const pausedStageId = await firstStageOf(tx, task.boardId, 'paused');
  if (pausedStageId === undefined) return null;
  if (!(await mayMove(tx, ctx, task))) return null;
  // A paused column with rules the task does not meet keeps it where it is: pausing it is a side
  // effect of playing another task, nobody chose to move it there.
  if ((await unmetColumnRules(tx, task, pausedStageId)).length > 0) return null;
  await tx
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(eq(boardStages.id, pausedStageId))
    .for('update');
  const [locked] = await tx
    .select({ stageId: tasks.stageId })
    .from(tasks)
    .where(eq(tasks.id, task.id))
    .for('update');
  // Deleted or moved by someone between the read and the lock: where it is now is their choice.
  if (locked?.stageId !== task.stageId) return null;
  // Asked under the task's lock: nobody can start a timer on it meanwhile.
  if (await othersCountOn(tx, task.id, userId)) return null;
  return pausedStageId;
}

/**
 * Point 2 for every task the person leaves by playing `played`: the one counting now, then those
 * they had paused, each with the paused stage it goes to. Stages and tasks are locked from here on.
 */
export async function tasksToPause(
  tx: Tx,
  ctx: CommandContext,
  userId: string,
  played: TaskRow,
  counting: TaskRow | undefined,
): Promise<{ task: TaskRow; pausedStageId: string }[]> {
  const pausedEarlier = await tasksPausedInCountingStage(tx, userId, played.id);
  const left = pausedEarlier.filter((task) => task.id !== counting?.id);
  if (counting) left.unshift(counting);

  const moving: { task: TaskRow; pausedStageId: string }[] = [];
  for (const task of left) {
    const pausedStageId = await pausedStageFor(tx, ctx, task, userId);
    if (pausedStageId !== null) moving.push({ task, pausedStageId });
  }
  return moving;
}

/** Point 2, second half: the move itself, an ordinary `tasks.move`. */
export async function movePausedTask(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  task: TaskRow,
  pausedStageId: string,
): Promise<void> {
  await moveTask.run(tx, ctx, { number: task.number, stageId: pausedStageId }, io);
}

/** Point 3: the person who plays a task nobody is assigned to becomes its assignee. */
export async function assignIfNobodyIs(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  task: TaskRow,
  userId: string,
): Promise<void> {
  // Locked first, so two people playing it at once do not both find it unassigned.
  await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, task.id)).for('update');
  const assigned = await assigneesOf(tx, task.id);
  if (assigned.length > 0) return;
  // Whoever starts a timer assigns themselves: not a choice of assignees, so no Atribuir.
  await assertAssignableOnBoard(tx, ctx.actor, task.boardId, [userId]);
  await assign(tx, io.emit, task.id, [userId], 0, ctx.now);
}
