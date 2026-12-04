// The moment the date fields store for a picked day is that day's local noon (apps/web
// task/dates.ts), so a day reads the same wherever it is shown. Automations that set a date use
// the same moment, in the company's time zone.
import { localDate } from './time.js';

const DAY_MS = 86_400_000;

/** Noon, in `timeZone`, of the local day `dayCount` days after the one `at` falls on. */
export function localNoonAfterDays(at: Date, dayCount: number, timeZone: string): Date {
  const [year, month, day] = localDate(at, timeZone).split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const noonAsIfUtc = Date.UTC(year, month - 1, day, 12) + dayCount * DAY_MS;
  // The zone's offset at that moment, read from what its clock shows then.
  const offsetMs = wallClockAsIfUtc(new Date(noonAsIfUtc), timeZone) - noonAsIfUtc;
  return new Date(noonAsIfUtc - offsetMs);
}

function wallClockAsIfUtc(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'));
}
