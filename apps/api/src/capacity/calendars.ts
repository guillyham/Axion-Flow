// The calendars capacity needs for a set of people: their work schedules, their time off and the
// company's holidays (with personal ones, which carry a user id). Only the columns the hours are
// counted from (sprintCapacityMinutes), not whole rows: notes and timestamps are for the screens
// that show the calendars (owner, 2026-12-09: read only what is used).
import { holidays, userTimeOff, userWorkSchedules, type Db } from '@rr/db';
import type { CivilPeriod } from '@rr/shared';
import { and, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';

/**
 * `timeOffDuring`, when the hours are counted over those days alone (a week): only the time off
 * that shares a day with them, instead of everyone's whole history. Sprints read all of it,
 * because a task's share of another sprint is counted over that sprint's own days
 * (`periodShare`, packages/shared/src/capacity-load.ts).
 */
export async function participantCalendars(
  db: Db,
  people: string[],
  companyId: string,
  options: { timeOffDuring?: CivilPeriod } = {},
) {
  if (!people.length) return { schedules: [], timeOff: [], holidayRows: [] };
  const timeOffOfPeople: SQL[] = [inArray(userTimeOff.userId, people)];
  if (options.timeOffDuring) {
    timeOffOfPeople.push(
      lte(userTimeOff.startsOn, options.timeOffDuring.endsOn),
      gte(userTimeOff.endsOn, options.timeOffDuring.startsOn),
    );
  }
  const [schedules, timeOff, holidayRows] = await Promise.all([
    db
      .select({
        userId: userWorkSchedules.userId,
        weekday: userWorkSchedules.weekday,
        workMinutes: userWorkSchedules.workMinutes,
      })
      .from(userWorkSchedules)
      .where(inArray(userWorkSchedules.userId, people)),
    db
      .select({
        userId: userTimeOff.userId,
        startsOn: userTimeOff.startsOn,
        endsOn: userTimeOff.endsOn,
      })
      .from(userTimeOff)
      .where(and(...timeOffOfPeople)),
    db
      .select({
        userId: holidays.userId,
        holidayOn: holidays.holidayOn,
        isAnnual: holidays.isAnnual,
      })
      .from(holidays)
      .where(eq(holidays.companyId, companyId)),
  ]);
  return { schedules, timeOff, holidayRows };
}
