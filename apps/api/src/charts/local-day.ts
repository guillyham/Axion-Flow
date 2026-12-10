// The company-time-zone day of a moment, as the sprint charts ask for it: tens of thousands of
// times per request on a big board (every change of every task, several times over). Asking
// `Intl.DateTimeFormat` each time was a large part of a chart's cost (docs/reports/
// 2026-12-10-sprint-screens-load.md), so the day is remembered per quarter of an hour.
//
// A quarter hour's day is remembered only when its first and last millisecond fall on the same
// day. Within a quarter hour the day can change only at a midnight or a clock change, and either
// makes its two ends fall on different days (no clock ever went back over midnight and forward
// again within fifteen minutes); such a quarter hour is asked of `localDate` moment by moment.
// Offsets are whole quarter hours almost everywhere, so local midnight starts a quarter hour and
// nearly every quarter hour is remembered. local-day.test.ts compares the two around clock
// changes of zones that made them at odd times.
import { localDate } from '@rr/shared';

const QUARTER_HOUR_MS = 15 * 60 * 1000;

/** Quarter hours remembered at most, per time zone: about four years' worth. */
const MAX_REMEMBERED = 150_000;

/** Per time zone: the day of each quarter hour asked about (by its number since 1970). */
const daysByZone = new Map<string, Map<number, string>>();

/** `localDate(at, timeZone)`, remembered per quarter hour. */
export function localDay(at: Date, timeZone: string): string {
  const quarter = Math.floor(at.getTime() / QUARTER_HOUR_MS);
  let days = daysByZone.get(timeZone);
  if (!days) {
    days = new Map();
    daysByZone.set(timeZone, days);
  }
  const known = days.get(quarter);
  if (known !== undefined) return known;

  const start = quarter * QUARTER_HOUR_MS;
  const firstDay = localDate(new Date(start), timeZone);
  const lastDay = localDate(new Date(start + QUARTER_HOUR_MS - 1), timeZone);
  if (firstDay !== lastDay) return localDate(at, timeZone);
  if (days.size >= MAX_REMEMBERED) days.clear();
  days.set(quarter, firstDay);
  return firstDay;
}
