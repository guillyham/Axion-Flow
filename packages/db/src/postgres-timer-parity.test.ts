import fc from 'fast-check';
import { newId, weekdays, scheduledTimerPieces, type TimerSchedule } from '@rr/shared';
import { eq, sql } from 'drizzle-orm';
import { companies, users, userWorkSchedules, userTimeOff, holidays } from './schema/index.js';
import { queryRows } from './client.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

test('PostgreSQL timer clipping matches the shared counter across schedules, absences, milliseconds and DST', async () => {
  const test = await createTestDb();
  const companyId = newId();
  const userId = newId();
  try {
    await test.db
      .insert(companies)
      .values({ id: companyId, name: 'Timer parity', timezone: 'UTC' });
    await test.db.insert(users).values({
      id: userId,
      companyId,
      username: 'timer-parity',
      name: 'Timer',
      role: 'member',
      profileId: await builtInProfileIdFor(test.db, companyId, 'member'),
    });
    const cases = [
      { zone: 'America/Sao_Paulo', base: Date.parse('2026-11-27T00:00:00Z') },
      { zone: 'America/New_York', base: Date.parse('2026-03-07T00:00:00Z') },
      { zone: 'America/New_York', base: Date.parse('2026-10-31T00:00:00Z') },
      { zone: 'America/Sao_Paulo', base: Date.parse('2018-11-03T00:00:00Z') },
    ];
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 172800000 }),
        fc.integer({ min: 0, max: 259200000 }),
        fc.boolean(),
        fc.boolean(),
        async (index, offset, duration, saved, absent) => {
          const { zone, base } = cases[index]!;
          await test.db
            .update(companies)
            .set({ timezone: zone })
            .where(eq(companies.id, companyId));
          await test.db.delete(userWorkSchedules);
          await test.db.delete(userTimeOff);
          await test.db.delete(holidays);
          const days = weekdays.map((weekday, i) => ({
            weekday,
            workMinutes: i < 5 ? 480 : 0,
            startsAt: i < 5 ? '08:00' : null,
            endsAt: i < 5 ? '17:00' : null,
            lunchStartsAt: i < 5 ? '12:00' : null,
            lunchEndsAt: i < 5 ? '13:00' : null,
          }));
          if (saved)
            await test.db.insert(userWorkSchedules).values(days.map((day) => ({ ...day, userId })));
          const day = new Date(base + 86400000).toISOString().slice(0, 10);
          const calendar = absent ? [{ holidayOn: day, isAnnual: true }] : [];
          if (absent) {
            await test.db
              .insert(holidays)
              .values({ companyId, name: 'Calendar', holidayOn: day, isAnnual: true });
            await test.db.insert(userTimeOff).values({ userId, startsOn: day, endsOn: day });
          }
          const schedule: TimerSchedule = {
            timeZone: zone,
            days: saved ? days : null,
            timeOff: absent ? [{ startsOn: day, endsOn: day }] : [],
            holidays: calendar,
          };
          const from = new Date(base + offset),
            to = new Date(base + offset + duration);
          const expected = scheduledTimerPieces(from, to, schedule).reduce(
            (sum, p) => sum + p.durationSeconds,
            0,
          );
          const [row] = await queryRows<{ seconds: number }>(
            test.db,
            sql`SELECT counted_timer_seconds(${userId},${companyId},${from}::timestamptz,${to}::timestamptz) AS seconds`,
          );
          expect(Number(row?.seconds), JSON.stringify({ zone, from, to, saved, absent })).toBe(
            expected,
          );
        },
      ),
      { numRuns: 100, seed: 62026 },
    );
  } finally {
    await test.drop();
  }
}, 60000);
