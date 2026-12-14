// The time of the timers still running on some tasks, for the task table's rows (task-table.ts).
// A running timer's entry keeps 0 seconds until it stops, so a sum of `duration_seconds` leaves it
// out; the board and the task screen count it to now on its person's working hours (spec §15,
// board-time.ts). The table counts it the same way, split by day so Atividade puts each day's part
// on its day (bug 2026-12-14, task 64290: a timer running for three days showed 00h00 and 0%).
import { timeEntries, type Db } from '@rr/db';
import { scheduledTimerPieces } from '@rr/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { readTimerSchedules } from '../commands/timer-schedules.js';

export type DaySeconds = { workedOn: string; seconds: number };

/** Each task's running timers, counted to `now`, as seconds per day; tasks without one are absent. */
export async function runningTimePerTask(
  db: Db,
  companyId: string,
  taskIds: readonly string[],
  now: Date,
): Promise<Map<string, DaySeconds[]>> {
  if (taskIds.length === 0) return new Map();
  const running = await db
    .select({
      taskId: timeEntries.taskId,
      userId: timeEntries.userId,
      startedAt: timeEntries.startedAt,
    })
    .from(timeEntries)
    .where(
      and(
        inArray(timeEntries.taskId, [...taskIds]),
        eq(timeEntries.source, 'timer'),
        isNull(timeEntries.endedAt),
      ),
    );
  const schedules = await readTimerSchedules(
    db,
    companyId,
    running.map((timer) => timer.userId),
  );
  const byTask = new Map<string, DaySeconds[]>();
  for (const timer of running) {
    const schedule = schedules.get(timer.userId);
    if (!schedule || timer.startedAt === null) continue;
    const pieces = scheduledTimerPieces(timer.startedAt, now, schedule).map((piece) => ({
      workedOn: piece.workedOn,
      seconds: piece.durationSeconds,
    }));
    byTask.set(timer.taskId, [...(byTask.get(timer.taskId) ?? []), ...pieces]);
  }
  return byTask;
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
