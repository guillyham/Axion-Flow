// The time of the timers still running, for every total that adds time up in PostgreSQL. A running
// timer's entry keeps 0 seconds until it stops, so a sum of `duration_seconds` leaves it out, while
// the board and the task screen count it to now on its person's working hours (spec §15,
// board-time.ts). The totals count it the same way, each day's part on its day (bugs 2026-12-14,
// task 64290, and 2026-12-17: projects, clients, capacity and Perguntar counted stopped time only).
//
// A person has one running timer at most, so there are few: they are read apart and split here,
// and the sums over a company's whole time stay as they are.
import { projects, tasks, timeEntries, users, type Db } from '@rr/db';
import { scheduledTimerPieces } from '@rr/shared';
import { and, eq, inArray, isNotNull, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { readTimerSchedules } from '../commands/timer-schedules.js';

export type DaySeconds = { workedOn: string; seconds: number };

/** What one running timer counted on one day, with the task it runs on. */
export type RunningDay = DaySeconds & {
  taskId: string;
  projectId: string | null;
  clientId: string | null;
  userId: string;
  userName: string;
};

/**
 * The company's running timers, counted to `now`, one row for each day. `which` keeps some of them:
 * a condition over `tasks` and `time_entries`, the same the caller's sum has.
 */
export async function readRunningDays(
  db: Db,
  companyId: string,
  now: Date,
  which?: SQL,
): Promise<RunningDay[]> {
  const running = await db
    .select({
      taskId: tasks.id,
      projectId: tasks.projectId,
      clientId: projects.clientId,
      userId: timeEntries.userId,
      userName: users.name,
      startedAt: timeEntries.startedAt,
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    // `running_user_id` is set while the timer runs only, and is indexed.
    .where(and(isNotNull(timeEntries.runningUserId), eq(timeEntries.companyId, companyId), which));
  if (running.length === 0) return [];
  const schedules = await readTimerSchedules(
    db,
    companyId,
    running.map((timer) => timer.userId),
  );
  return running.flatMap(({ startedAt, ...timer }) =>
    scheduledTimerPieces(startedAt!, now, schedules.get(timer.userId)!).map((piece) => ({
      ...timer,
      workedOn: piece.workedOn,
      seconds: piece.durationSeconds,
    })),
  );
}

/** Each task's running timers as seconds per day; tasks without one are absent. */
export async function runningTimePerTask(
  db: Db,
  companyId: string,
  taskIds: readonly string[],
  now: Date,
): Promise<Map<string, DaySeconds[]>> {
  const byTask = new Map<string, DaySeconds[]>();
  if (taskIds.length === 0) return byTask;
  const days = await readRunningDays(db, companyId, now, inArray(tasks.id, [...taskIds]));
  for (const { taskId, workedOn, seconds } of days) {
    byTask.set(taskId, [...(byTask.get(taskId) ?? []), { workedOn, seconds }]);
  }
  return byTask;
}

export function totalSeconds(days: readonly DaySeconds[]): number {
  return days.reduce((sum, day) => sum + day.seconds, 0);
}

/** `days` added up by what `idOf` gives; a day with no id (a task without a project) is left out. */
export function secondsById(
  days: readonly RunningDay[],
  idOf: (day: RunningDay) => string | null,
): Map<string, number> {
  const byId = new Map<string, number>();
  for (const day of days) {
    const id = idOf(day);
    if (id !== null) byId.set(id, (byId.get(id) ?? 0) + day.seconds);
  }
  return byId;
}

/** The seconds `byId` has for the row's `id`, or 0: to add to a sum PostgreSQL sorts or filters by. */
export function secondsOfRow(id: AnyColumn, byId: ReadonlyMap<string, number>): SQL {
  if (byId.size === 0) return sql`0`;
  return sql`coalesce((${JSON.stringify(Object.fromEntries(byId))}::jsonb ->> ${id}::text)::bigint, 0)`;
}

/** `stopped` and `running` added up per day, each day once. */
export function addDaySeconds(
  stopped: readonly DaySeconds[],
  running: readonly DaySeconds[],
): DaySeconds[] {
  const byDay = new Map<string, number>();
  for (const day of [...stopped, ...running]) {
    byDay.set(day.workedOn, (byDay.get(day.workedOn) ?? 0) + day.seconds);
  }
  return [...byDay].map(([workedOn, seconds]) => ({ workedOn, seconds }));
}
