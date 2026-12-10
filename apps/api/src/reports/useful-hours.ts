// Scheduled capacity through the report's snapshot time, excluding weekends and saved time off,
// and the workdays that time off covered: a day of Férias counts as its requirement met, and the
// report says how many there were (owner, 2026-12-10).
import {
  defaultWorkSchedule,
  isHolidayOn,
  localDate,
  weekdays,
  type WorkDay,
  type HolidayDay,
} from '@rr/shared';

const clockSeconds = (clock: string) =>
  Number(clock.slice(0, 2)) * 3600 + Number(clock.slice(3, 5)) * 60;
const overlap = (start: number, end: number, until: number) =>
  Math.max(0, Math.min(end, until) - start);

type ScheduleDay = Pick<
  WorkDay,
  'weekday' | 'workMinutes' | 'startsAt' | 'endsAt' | 'lunchStartsAt' | 'lunchEndsAt'
>;
type TimeOffPeriod = { startsOn: string; endsOn: string };

/** The days from `from` to `to`, both included, as `YYYY-MM-DD`. */
function* daysOf(from: string, to: string): Generator<string> {
  for (let date = Date.parse(from); date <= Date.parse(to); date += 86_400_000)
    yield new Date(date).toISOString().slice(0, 10);
}

function isTimeOffOn(timeOff: readonly TimeOffPeriod[], day: string): boolean {
  return timeOff.some((period) => period.startsOn <= day && period.endsOn >= day);
}

/** The person's schedule for the weekday of `day`, or the default one when they have none. */
function workDayOf(schedule: readonly ScheduleDay[], day: string): ScheduleDay {
  const weekday = weekdays[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!;
  return (
    schedule.find((row) => row.weekday === weekday) ??
    defaultWorkSchedule().find((row) => row.weekday === weekday)!
  );
}

/**
 * The workdays of the period, up to the report's day, that the person's time off covered: days
 * their schedule has hours on. A holiday inside the time off is still a day of Férias.
 */
export function timeOffDays(
  from: string,
  to: string,
  timezone: string,
  now: Date,
  schedule: readonly ScheduleDay[],
  timeOff: readonly TimeOffPeriod[],
): number {
  const today = localDate(now, timezone);
  let count = 0;
  for (const day of daysOf(from, to)) {
    if (day > today) break;
    if (isTimeOffOn(timeOff, day) && workDayOf(schedule, day).workMinutes > 0) count += 1;
  }
  return count;
}

export function usefulSeconds(
  from: string,
  to: string,
  timezone: string,
  now: Date,
  schedule: readonly ScheduleDay[],
  timeOff: readonly TimeOffPeriod[],
  holidays: readonly HolidayDay[] = [],
): number {
  const today = localDate(now, timezone);
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const elapsedToday = clockSeconds(clock) + Number(clock.slice(6, 8));
  let total = 0;
  for (const day of daysOf(from, to)) {
    if (isHolidayOn(holidays, day)) continue;
    if (day > today || isTimeOffOn(timeOff, day)) continue;
    const work = workDayOf(schedule, day);
    if (day < today) {
      total += work.workMinutes * 60;
      continue;
    }
    // The configured load can differ from shift length. Scale the elapsed shift to that load.
    const start = clockSeconds(work.startsAt ?? '08:00');
    const end = clockSeconds(work.endsAt ?? '17:00');
    const lunchStart = work.lunchStartsAt ? clockSeconds(work.lunchStartsAt) : end;
    const lunchEnd = work.lunchEndsAt ? clockSeconds(work.lunchEndsAt) : end;
    const shift = end - start - (lunchEnd - lunchStart);
    const elapsed = overlap(start, end, elapsedToday) - overlap(lunchStart, lunchEnd, elapsedToday);
    if (shift > 0) total += Math.floor((work.workMinutes * 60 * elapsed) / shift);
  }
  return total;
}
