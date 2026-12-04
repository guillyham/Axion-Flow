// A task's recorded time by company workday. Running stretches are split at midnight on read,
// using the same rule as pause; reading the history never changes the underlying entries. Each
// running timer also comes as a counted snapshot (projectTimer), so a client ticks its day itself.
import { timeEntries, users, type Db } from '@rr/db';
import { projectTimer, scheduledTimerPieces, type TaskDailyTimeResponse } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { companyTimeZone } from '../commands/timers.js';
import { readTimerSchedules } from '../commands/timer-schedules.js';

type TimeDay = TaskDailyTimeResponse['items'][number];
type PersonDay = TaskDailyTimeResponse['people'][number]['items'][number];
type RunningTimer = TaskDailyTimeResponse['running'][number];

function emptyDay(workedOn: string): TimeDay {
  return { workedOn, timerSeconds: 0, manualSeconds: 0, importedSeconds: 0, totalSeconds: 0 };
}

function addSource(day: TimeDay, source: 'timer' | 'manual' | 'imported', seconds: number) {
  if (source === 'timer') day.timerSeconds += seconds;
  if (source === 'manual') day.manualSeconds += seconds;
  if (source === 'imported') day.importedSeconds += seconds;
}

function finishDays<T extends TimeDay>(days: Map<string, T>): T[] {
  const items = [...days.values()].sort((a, b) => b.workedOn.localeCompare(a.workedOn));
  for (const day of items)
    day.totalSeconds = day.timerSeconds + day.manualSeconds + day.importedSeconds;
  return items;
}

export async function readTaskDailyTime(
  db: Db,
  task: { id: string; number: number; companyId: string },
  now: Date,
): Promise<TaskDailyTimeResponse> {
  const rows = await db
    .select({
      workedOn: timeEntries.workedOn,
      source: timeEntries.source,
      durationSeconds: timeEntries.durationSeconds,
      startedAt: timeEntries.startedAt,
      endedAt: timeEntries.endedAt,
      userId: timeEntries.userId,
      userName: users.name,
    })
    .from(timeEntries)
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .where(eq(timeEntries.taskId, task.id));
  const hasRunningTimer = rows.some((row) => row.source === 'timer' && row.endedAt === null);
  const zone = hasRunningTimer ? await companyTimeZone(db, task.companyId) : '';
  const schedules = await readTimerSchedules(
    db,
    task.companyId,
    rows.filter((row) => row.source === 'timer' && row.endedAt === null).map((row) => row.userId),
    zone,
  );
  const days = new Map<string, TimeDay>();
  const runningTimers: RunningTimer[] = [];
  const people = new Map<
    string,
    { userId: string; userName: string; days: Map<string, PersonDay> }
  >();
  for (const row of rows) {
    const person = people.get(row.userId) ?? {
      userId: row.userId,
      userName: row.userName,
      days: new Map<string, PersonDay>(),
    };
    people.set(row.userId, person);
    const running = row.source === 'timer' && row.endedAt === null;
    const pieces = running
      ? scheduledTimerPieces(
          row.startedAt!,
          new Date(Math.max(now.getTime(), row.startedAt!.getTime())),
          schedules.get(row.userId)!,
        )
      : [{ workedOn: row.workedOn, durationSeconds: row.durationSeconds }];
    if (running) {
      runningTimers.push({
        userId: row.userId,
        // What it counts after now counts on the last piece's day: its window ends by midnight.
        workedOn: pieces.at(-1)!.workedOn,
        runningTime: projectTimer(row.startedAt!, now, schedules.get(row.userId)!),
      });
    }
    for (const piece of pieces) {
      const day = days.get(piece.workedOn) ?? emptyDay(piece.workedOn);
      days.set(piece.workedOn, day);
      const personDay = person.days.get(piece.workedOn) ?? {
        ...emptyDay(piece.workedOn),
        recordedSeconds: 0,
      };
      person.days.set(piece.workedOn, personDay);
      addSource(day, row.source, piece.durationSeconds);
      addSource(personDay, row.source, piece.durationSeconds);
      if (!running) personDay.recordedSeconds += piece.durationSeconds;
    }
  }
  return {
    taskNumber: task.number,
    hasRunningTimer,
    items: finishDays(days),
    people: [...people.values()].map((person) => ({
      userId: person.userId,
      userName: person.userName,
      items: finishDays(person.days),
    })),
    running: runningTimers,
  };
}
