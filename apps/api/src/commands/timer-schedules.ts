// Batch the private schedule data used by timer writes, live totals, daily history and reports.
import { holidays, userWorkSchedules, userTimeOff, type Db, type Tx } from '@rr/db';
import { weekdays, type TimerSchedule } from '@rr/shared';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { companyTimeZone } from './company-time-zone.js';

export async function readTimerSchedules(
  db: Db | Tx,
  companyId: string,
  userIds: readonly string[],
  zone?: string,
): Promise<Map<string, TimerSchedule>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map();
  // Db may be a transaction: a PostgreSQL client executes one query at a time.
  const timeZone = zone ?? (await companyTimeZone(db, companyId));
  const rows = await db
    .select()
    .from(userWorkSchedules)
    .where(inArray(userWorkSchedules.userId, ids));
  const timeOff = await db.select().from(userTimeOff).where(inArray(userTimeOff.userId, ids));
  const calendar = await db
    .select()
    .from(holidays)
    .where(
      and(
        eq(holidays.companyId, companyId),
        or(isNull(holidays.userId), inArray(holidays.userId, ids)),
      ),
    );
  return new Map(
    ids.map((id) => {
      const days = rows
        .filter((row) => row.userId === id)
        .map((row) => ({
          weekday: row.weekday,
          workMinutes: row.workMinutes,
          startsAt: row.startsAt?.slice(0, 5) ?? null,
          endsAt: row.endsAt?.slice(0, 5) ?? null,
          lunchStartsAt: row.lunchStartsAt?.slice(0, 5) ?? null,
          lunchEndsAt: row.lunchEndsAt?.slice(0, 5) ?? null,
        }))
        .sort((a, b) => weekdays.indexOf(a.weekday) - weekdays.indexOf(b.weekday));
      return [
        id,
        {
          timeZone,
          days: days.length ? days : null,
          timeOff: timeOff.filter((period) => period.userId === id),
          holidays: calendar.filter((holiday) => holiday.userId === null || holiday.userId === id),
        },
      ];
    }),
  );
}
