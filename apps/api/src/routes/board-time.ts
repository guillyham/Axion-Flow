// Each card's time on a board (GET /boards/:id/time), or on the tasks Eu lists (GET /tasks/time):
// the finished time of everyone per task, and whose timers run on it. The board and Eu ask for it
// on every open, so it is added up in PostgreSQL: reading every entry of the board into the API
// first took 1.1 s on a board of 20,000 tasks, and a board of more than 65,535 tasks could not be
// asked at all (one bind parameter per task id). See docs/reports/2026-12-03-scale-simulation.md.
import { tasks, timeEntries, users, visibleTasks, visibleTasksOfBoard, type Db } from '@rr/db';
import { projectTimer, type Actor, type BoardTimeResponse } from '@rr/shared';
import { and, asc, count, eq, gt, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import { readTimerSchedules } from '../commands/timer-schedules.js';

/** A timer entry that has not stopped yet: its time counts to now, not into the finished total. */
const isRunningEntry = sql`(${timeEntries.source} = 'timer' and ${timeEntries.endedAt} is null)`;

/**
 * Per visible task of the board that has any time: its number and finished seconds.
 */
export function boardTimeTotalsQuery(db: Db, actor: Actor, boardId: string) {
  return timeTotalsQuery(db, visibleTasksOfBoard(db, actor, boardId));
}

/**
 * Per task matching `whichTasks` (a condition on `tasks` that includes visibility) that has any
 * time: its number and finished seconds. Each task's entries are summed through the
 * `time_entries` index on `task_id` (a lateral subquery): joining the board's tasks to the entries
 * made PostgreSQL hash every entry of the company by its rr_ci task id, 200 ms for a sprint of
 * 1,500 tasks.
 */
function timeTotalsQuery(db: Db, whichTasks: SQL) {
  const timeOfTask = db
    .select({
      workedSeconds:
        sql<number>`coalesce(sum(${timeEntries.durationSeconds}) filter (where not ${isRunningEntry}), 0)::int`.as(
          'worked_seconds',
        ),
      entryCount: count().as('entry_count'),
    })
    .from(timeEntries)
    .where(eq(timeEntries.taskId, tasks.id))
    .as('time_of_task');
  return db
    .select({ taskNumber: tasks.number, workedSeconds: timeOfTask.workedSeconds })
    .from(tasks)
    .innerJoinLateral(timeOfTask, sql`true`)
    .where(and(whichTasks, gt(timeOfTask.entryCount, 0)))
    .orderBy(asc(tasks.number));
}

/** The timers running on the tasks matching `whichTasks`, with whose they are. */
function runningTimersQuery(db: Db, whichTasks: SQL) {
  return db
    .select({
      taskNumber: tasks.number,
      userId: timeEntries.userId,
      userName: users.name,
      startedAt: timeEntries.startedAt,
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .where(and(isNotNull(timeEntries.runningUserId), isRunningEntry, whichTasks))
    .orderBy(asc(timeEntries.startedAt));
}

type RunningTimer = BoardTimeResponse['items'][number]['running'][number];

/** The running timers by task number, each projected to `now` on its person's schedule. */
async function runningTimersByTask(
  db: Db,
  actor: Actor,
  whichTasks: SQL,
  now: Date,
): Promise<Map<number, RunningTimer[]>> {
  const rows = await runningTimersQuery(db, whichTasks);
  const schedules = await readTimerSchedules(
    db,
    actor.companyId,
    rows.map((row) => row.userId),
  );
  const byTask = new Map<number, RunningTimer[]>();
  for (const row of rows) {
    const schedule = schedules.get(row.userId);
    const timer: RunningTimer = {
      userId: row.userId,
      userName: row.userName,
      startedAt: row.startedAt!.toISOString(),
      ...(schedule ? { runningTime: projectTimer(row.startedAt!, now, schedule) } : {}),
    };
    byTask.set(row.taskNumber, [...(byTask.get(row.taskNumber) ?? []), timer]);
  }
  return byTask;
}

/** The board's time: one item per visible task with any time, finished or running. */
export function readBoardTime(
  db: Db,
  actor: Actor,
  boardId: string,
  now: Date,
): Promise<BoardTimeResponse> {
  return readTimeOf(db, actor, visibleTasksOfBoard(db, actor, boardId), now);
}

/**
 * The time of the tasks Eu lists, whatever their boards: one item per visible task of `numbers`
 * with any time. A task the reader cannot see is left out like a missing one.
 */
export function readTasksTime(
  db: Db,
  actor: Actor,
  numbers: readonly number[],
  now: Date,
): Promise<BoardTimeResponse> {
  const listedAndVisible = and(visibleTasks(db, actor), inArray(tasks.number, [...numbers]))!;
  return readTimeOf(db, actor, listedAndVisible, now);
}

async function readTimeOf(
  db: Db,
  actor: Actor,
  whichTasks: SQL,
  now: Date,
): Promise<BoardTimeResponse> {
  const totals = await timeTotalsQuery(db, whichTasks);
  const running = await runningTimersByTask(db, actor, whichTasks, now);
  const items = totals.map((total) => ({
    taskNumber: total.taskNumber,
    workedSeconds: total.workedSeconds,
    running: running.get(total.taskNumber) ?? [],
  }));
  return { items };
}
