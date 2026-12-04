// The calendars capacity needs for a set of people: their work schedules, their time off and the
// company's holidays (with personal ones, which carry a user id).
import { holidays, userTimeOff, userWorkSchedules, type Db } from '@rr/db';
import { eq, inArray } from 'drizzle-orm';

export async function participantCalendars(db: Db, people: string[], companyId: string) {
  if (!people.length) return { schedules: [], timeOff: [], holidayRows: [] };
  const [schedules, timeOff, holidayRows] = await Promise.all([
    db.select().from(userWorkSchedules).where(inArray(userWorkSchedules.userId, people)),
    db.select().from(userTimeOff).where(inArray(userTimeOff.userId, people)),
    db.select().from(holidays).where(eq(holidays.companyId, companyId)),
  ]);
  return { schedules, timeOff, holidayRows };
}
