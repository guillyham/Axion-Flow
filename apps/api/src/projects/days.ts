// The project pages' "Atividade": calendar days of the company's time zone, written `YYYY-MM-DD`
// like `time_entries.worked_on`, so they compare as text. Stepping between days is
// charts/calendar-days.ts, shared with the sprint charts.
import { ACTIVITY_DAYS, localDate } from '@rr/shared';
import { addDays } from '../charts/calendar-days.js';

/** "Atividade"'s days: the last `ACTIVITY_DAYS` days up to today, the oldest first. */
export function activityDays(now: Date, timeZone: string): string[] {
  const today = localDate(now, timeZone);
  const days: string[] = [];
  for (let back = ACTIVITY_DAYS - 1; back >= 0; back -= 1) days.push(addDays(today, -back));
  return days;
}

/** Seconds per day, in the order of `days`; a day with no row is 0. */
export function secondsPerDay(
  days: readonly string[],
  rows: readonly { workedOn: string; seconds: number }[],
): number[] {
  const byDay = new Map(rows.map((row) => [row.workedOn, row.seconds]));
  return days.map((day) => byDay.get(day) ?? 0);
}
