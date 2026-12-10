// A person's work schedule and time off (Configurações › Usuários, user request 2026-11-29):
// Carga horária, Turno and Intervalo de almoço for each weekday, and Férias / folgas. Writing
// either needs `people.edit` reaching the person, or Hor�rios e calend�rio (calendar-access.ts); a person the actor cannot
// see is `not_found`. The rules (a shift ends after it starts, lunch sits inside the shift, time
// off does not end before it starts) are `workDayProblems` and `timeOffProblems` of @rr/shared,
// which the request schemas already check; editing one side of a period checks the merged result
// here.
//
// Time reports and Eu read the schedule later through `readWorkSchedule` (hours expected per
// weekday) and `user_time_off` (days off).
import { assertCanSee, users, userTimeOff, userWorkSchedules, type Db, type Tx } from '@rr/db';
import {
  AppError,
  defaultWorkSchedule,
  idInput,
  newId,
  setWorkScheduleBody,
  timeOffBody,
  timeOffProblems,
  updateTimeOffBody,
  weekdays,
  type Actor,
  type WorkDay,
  type WorkScheduleResponse,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { changedFields } from './changes.js';
import { assertCanEditCalendarOf } from './calendar-access.js';
import { readHolidays } from './holidays.js';

/** PostgreSQL answers a TIME as `HH:MM:SS`; the API speaks `HH:MM`. */
function clockTime(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5);
}

/** The person's week, Monday first; the default week when it was never set. */
export async function readWorkSchedule(db: Db | Tx, userId: string): Promise<WorkScheduleResponse> {
  const [person] = await db
    .select({ companyId: users.companyId })
    .from(users)
    .where(eq(users.id, userId));
  if (!person) throw new AppError('not_found', 404);
  const holidays = await readHolidays(db, person.companyId, userId);
  const rows = await db
    .select()
    .from(userWorkSchedules)
    .where(eq(userWorkSchedules.userId, userId));
  if (rows.length === 0) return { days: defaultWorkSchedule(), isDefault: true, holidays };

  const byWeekday = new Map(rows.map((row) => [row.weekday, row]));
  const days = weekdays.map((weekday): WorkDay => {
    const row = byWeekday.get(weekday)!;
    return {
      weekday,
      workMinutes: row.workMinutes,
      startsAt: clockTime(row.startsAt),
      endsAt: clockTime(row.endsAt),
      lunchStartsAt: clockTime(row.lunchStartsAt),
      lunchEndsAt: clockTime(row.lunchEndsAt),
    };
  });
  return { days, isDefault: false, holidays };
}

/** Someone the actor sees, and a switch to change their schedule (calendar-access.ts). */
async function assertCanEditPerson(tx: Tx, actor: Actor, userId: string): Promise<void> {
  if (actor.kind !== 'system' && actor.kind !== 'user') throw new AppError('forbidden', 403);
  await assertCanSee('user', tx, actor, userId);
  await assertCanEditCalendarOf(tx, actor, userId);
}

function inWeekOrder(days: readonly WorkDay[]): WorkDay[] {
  return [...days].sort((a, b) => weekdays.indexOf(a.weekday) - weekdays.indexOf(b.weekday));
}

/**
 * Sets the person's whole week. Input: `{ userId, week: { days } }` (`setWorkScheduleBody`, seven
 * days in any order). Emits `user.work_schedule_set` with both weeks, Monday first; the same
 * week again emits nothing. Returns the week as stored.
 */
export const setWorkSchedule = defineCommand({
  name: 'users.setWorkSchedule',
  input: z.strictObject({ userId: idInput, week: setWorkScheduleBody }),
  async run(tx, ctx, input, io) {
    await assertCanEditPerson(tx, ctx.actor, input.userId);
    const before = await readWorkSchedule(tx, input.userId);
    const days = inWeekOrder(input.week.days);
    if (!before.isDefault && JSON.stringify(before.days) === JSON.stringify(days)) {
      return { days, isDefault: false, holidays: before.holidays };
    }

    await tx.delete(userWorkSchedules).where(eq(userWorkSchedules.userId, input.userId));
    await tx.insert(userWorkSchedules).values(
      days.map((day) => ({
        userId: input.userId,
        ...day,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })),
    );
    io.emit({
      type: 'user.work_schedule_set',
      entityType: 'user',
      entityId: input.userId,
      payload: { wasDefault: before.isDefault, before: { days: before.days }, after: { days } },
    });
    return { days, isDefault: false, holidays: before.holidays };
  },
});

type TimeOffRow = typeof userTimeOff.$inferSelect;

/** The period's fields as events and responses show them. */
function periodFields(row: Pick<TimeOffRow, 'startsOn' | 'endsOn' | 'note'>) {
  return { startsOn: row.startsOn, endsOn: row.endsOn, note: row.note };
}

/** A period of this person; another person's or none → `not_found`. */
async function lockPeriod(tx: Tx, userId: string, timeOffId: string): Promise<TimeOffRow> {
  const [row] = await tx
    .select()
    .from(userTimeOff)
    .where(and(eq(userTimeOff.id, timeOffId), eq(userTimeOff.userId, userId)))
    .for('update');
  if (!row) throw new AppError('not_found', 404);
  return row;
}

/**
 * Adds a period. Input: `{ userId, period: { startsOn, endsOn, note? } }`. Emits
 * `user.time_off_added`.
 */
export const addTimeOff = defineCommand({
  name: 'users.addTimeOff',
  input: z.strictObject({ userId: idInput, period: timeOffBody }),
  async run(tx, ctx, input, io) {
    await assertCanEditPerson(tx, ctx.actor, input.userId);
    const row: TimeOffRow = {
      id: newId(),
      userId: input.userId,
      startsOn: input.period.startsOn,
      endsOn: input.period.endsOn,
      note: input.period.note ?? null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(userTimeOff).values(row);
    io.emit({
      type: 'user.time_off_added',
      entityType: 'user',
      entityId: input.userId,
      payload: { timeOffId: row.id, after: periodFields(row) },
    });
    return { id: row.id, ...periodFields(row) };
  },
});

/** The period as it would be after `changes`, checked as a whole. */
function assertValidPeriod(period: { startsOn: string; endsOn: string }): void {
  const problems = timeOffProblems(period);
  if (problems.length === 0) return;
  const issues = problems.map((message) => ({ path: 'endsOn', message }));
  throw new AppError('validation', 400, { issues });
}

/**
 * Changes a period. Input: `{ userId, timeOffId, changes }` (`updateTimeOffBody`). Emits
 * `user.time_off_updated` with only what changed; nothing changed emits nothing.
 */
export const updateTimeOff = defineCommand({
  name: 'users.updateTimeOff',
  input: z.strictObject({ userId: idInput, timeOffId: idInput, changes: updateTimeOffBody }),
  async run(tx, ctx, input, io) {
    await assertCanEditPerson(tx, ctx.actor, input.userId);
    const row = await lockPeriod(tx, input.userId, input.timeOffId);
    const { changes } = input;
    const merged = {
      startsOn: changes.startsOn ?? row.startsOn,
      endsOn: changes.endsOn ?? row.endsOn,
      note: changes.note === undefined ? row.note : changes.note,
    };
    assertValidPeriod(merged);

    const { before, after, changed } = changedFields(periodFields(row), changes);
    if (changed) {
      await tx
        .update(userTimeOff)
        .set({ ...after, updatedAt: ctx.now })
        .where(eq(userTimeOff.id, row.id));
      io.emit({
        type: 'user.time_off_updated',
        entityType: 'user',
        entityId: input.userId,
        payload: { timeOffId: row.id, before, after },
      });
    }
    return { id: row.id, ...merged };
  },
});

/** Removes a period. Input: `{ userId, timeOffId }`. Emits `user.time_off_removed`. */
export const removeTimeOff = defineCommand({
  name: 'users.removeTimeOff',
  input: z.strictObject({ userId: idInput, timeOffId: idInput }),
  async run(tx, ctx, input, io) {
    await assertCanEditPerson(tx, ctx.actor, input.userId);
    const row = await lockPeriod(tx, input.userId, input.timeOffId);
    await tx.delete(userTimeOff).where(eq(userTimeOff.id, row.id));
    io.emit({
      type: 'user.time_off_removed',
      entityType: 'user',
      entityId: input.userId,
      payload: { timeOffId: row.id, before: periodFields(row) },
    });
    return { id: row.id };
  },
});
