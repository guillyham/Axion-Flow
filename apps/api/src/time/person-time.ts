// One person's time over some days, for Eu › Tempo and Ajustar registros (spec §24).
//
// A timer's row keeps the day it was started on until it stops, when it is split at each midnight
// (commands/timers.ts). One still running is split here the same way, or a timer left on overnight
// would put today's hours on yesterday (bug 2026-12-17).
import { timeEntries, visibleTimeEntryIds, type Db } from '@rr/db';
import { scheduledTimerPieces, type Actor } from '@rr/shared';
import { and, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import { readTimerSchedules } from '../commands/timer-schedules.js';
import type { TimeEntryRow } from '../commands/timers.js';

export type PersonDays = { userId: string; from: string; to: string };

/** The entries of those days, the newest day first; the running timer as one row for each day. */
export async function personTimeByDay(
  db: Db,
  actor: Actor,
  { userId, from, to }: PersonDays,
  now: Date,
): Promise<TimeEntryRow[]> {
  const isVisible = inArray(timeEntries.id, visibleTimeEntryIds(db, actor));
  const finished = await db
    .select()
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.userId, userId),
        gte(timeEntries.workedOn, from),
        lte(timeEntries.workedOn, to),
        isNull(timeEntries.runningUserId),
        isVisible,
      ),
    );
  // Whatever day it was started on: it may have run into these.
  const [running] = await db
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.runningUserId, userId), isVisible));
  const ofTheseDays = running
    ? (await splitPerDay(db, running, now)).filter(
        ({ workedOn }) => workedOn >= from && workedOn <= to,
      )
    : [];
  return [...finished, ...ofTheseDays].sort(newestDayFirst);
}

/** The pieces pausing it now would save; the last one is still running. */
async function splitPerDay(db: Db, running: TimeEntryRow, now: Date): Promise<TimeEntryRow[]> {
  const schedules = await readTimerSchedules(db, running.companyId, [running.userId]);
  const pieces = scheduledTimerPieces(running.startedAt!, now, schedules.get(running.userId)!);
  return pieces.map((piece, index) => ({
    ...running,
    startedAt: piece.startedAt,
    endedAt: index === pieces.length - 1 ? null : piece.endedAt,
    workedOn: piece.workedOn,
    durationSeconds: piece.durationSeconds,
  }));
}

/** Within a day, in the order it was worked; time without a start, added by hand, comes last. */
function newestDayFirst(one: TimeEntryRow, other: TimeEntryRow): number {
  if (one.workedOn !== other.workedOn) return one.workedOn < other.workedOn ? 1 : -1;
  const startOf = (row: TimeEntryRow) => row.startedAt?.getTime() ?? Infinity;
  if (startOf(one) !== startOf(other)) return startOf(one) - startOf(other);
  return one.createdAt.getTime() - other.createdAt.getTime();
}
