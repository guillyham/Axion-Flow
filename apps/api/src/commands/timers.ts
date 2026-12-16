// Stopping running timers (spec §15, §19): shared by the timer commands (time.ts) and by the task
// commands that stop timers as a side effect, a move into a paused or done stage and taking a
// person off a task (tasks.ts). Kept apart from time.ts so tasks.ts can use it without the two
// importing each other.
//
// A stopped stretch is split at each midnight of the company's time zone (§15): the entry keeps
// the first day, and each later day gets a row of its own. Activation timestamps stay intact;
// recorded seconds include only eligible saved-shift windows (zero outside them).
import { timeEntries, type Tx } from '@rr/db';
import { newId, scheduledTimerPieces, type TimerStopReason } from '@rr/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { Emit } from './bus.js';
import { readTimerSchedules } from './timer-schedules.js';
import { companyTimeZone } from './company-time-zone.js';
export { companyTimeZone } from './company-time-zone.js';

export type TimeEntryRow = typeof timeEntries.$inferSelect;

/** With `reason: 'switched'`: the task the person played instead, which the log names. */
export type SwitchedTo = { taskId: string; number: number };

/**
 * Stops a running timer at `now`: the entry keeps the first day's piece, and each later day gets a
 * row of its own (spec §15). Emits `time_entry.stopped` with every piece. Returns the pieces' rows.
 */
export async function stopTimer(
  tx: Tx,
  emit: Emit,
  entry: TimeEntryRow,
  now: Date,
  reason: TimerStopReason,
  timeZone: string,
  switchedTo?: SwitchedTo,
): Promise<TimeEntryRow[]> {
  // Never before it started, should a clock have gone back.
  const endedAt = now < entry.startedAt! ? entry.startedAt! : now;
  const schedules = await readTimerSchedules(tx, entry.companyId, [entry.userId], timeZone);
  const [first, ...later] = scheduledTimerPieces(
    entry.startedAt!,
    endedAt,
    schedules.get(entry.userId)!,
  );
  const firstRow = {
    ...entry,
    endedAt: first!.endedAt,
    workedOn: first!.workedOn,
    durationSeconds: first!.durationSeconds,
    runningUserId: null,
    updatedAt: now,
  };
  await tx
    .update(timeEntries)
    .set({
      endedAt: firstRow.endedAt,
      workedOn: firstRow.workedOn,
      durationSeconds: firstRow.durationSeconds,
      updatedAt: now,
    })
    .where(eq(timeEntries.id, entry.id));
  const laterRows: TimeEntryRow[] = later.map((piece) => ({
    ...entry,
    id: newId(),
    startedAt: piece.startedAt,
    endedAt: piece.endedAt,
    workedOn: piece.workedOn,
    durationSeconds: piece.durationSeconds,
    runningUserId: null,
    createdAt: now,
    updatedAt: now,
  }));
  if (laterRows.length > 0) {
    await tx.insert(timeEntries).values(laterRows.map(({ runningUserId: _, ...row }) => row));
  }

  const rows = [firstRow, ...laterRows];
  emit({
    type: 'time_entry.stopped',
    entityType: 'time_entry',
    entityId: entry.id,
    payload: {
      taskId: entry.taskId,
      userId: entry.userId,
      reason,
      ...(switchedTo === undefined
        ? {}
        : { switchedToTaskId: switchedTo.taskId, switchedToTaskNumber: switchedTo.number }),
      endedAt: endedAt.toISOString(),
      pieces: rows.map((row) => ({
        entryId: row.id,
        startedAt: row.startedAt!.toISOString(),
        endedAt: row.endedAt!.toISOString(),
        workedOn: row.workedOn,
        durationSeconds: row.durationSeconds,
      })),
    },
  });
  return rows;
}

/**
 * What the person's running timer on the task has counted on one day up to `now`, as stopping it
 * now would record it; 0 without one. It only grows until the timer stops.
 */
export async function countedByRunningTimer(
  tx: Tx,
  entry: Pick<TimeEntryRow, 'companyId' | 'taskId' | 'userId' | 'workedOn'>,
  now: Date,
): Promise<number> {
  const [running] = await tx
    .select({ startedAt: timeEntries.startedAt })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.taskId, entry.taskId),
        eq(timeEntries.userId, entry.userId),
        eq(timeEntries.source, 'timer'),
        isNull(timeEntries.endedAt),
      ),
    );
  if (!running?.startedAt || now <= running.startedAt) return 0;
  const schedules = await readTimerSchedules(tx, entry.companyId, [entry.userId]);
  return scheduledTimerPieces(running.startedAt, now, schedules.get(entry.userId)!)
    .filter((piece) => piece.workedOn === entry.workedOn)
    .reduce((seconds, piece) => seconds + piece.durationSeconds, 0);
}

/**
 * Stops the running timers on a task: everyone's (`userIds` omitted) or only these people's.
 * For a stage move into a paused or done stage (spec §19) and for people taken off the task.
 * The caller holds the task's row.
 */
export async function stopTimersOnTask(
  tx: Tx,
  emit: Emit,
  task: { id: string; companyId: string },
  now: Date,
  reason: TimerStopReason,
  userIds?: string[],
): Promise<void> {
  const running = await tx
    .select()
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.taskId, task.id),
        eq(timeEntries.source, 'timer'),
        isNull(timeEntries.endedAt),
      ),
    )
    .for('update');
  const stopping =
    userIds === undefined
      ? running
      : running.filter((entry) =>
          userIds.some((id) => id.toUpperCase() === entry.userId.toUpperCase()),
        );
  if (stopping.length === 0) return;
  const timeZone = await companyTimeZone(tx, task.companyId);
  for (const entry of stopping) await stopTimer(tx, emit, entry, now, reason, timeZone);
}
