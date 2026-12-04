// Scheduled capacity through the report's snapshot time, excluding weekends and saved time off.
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

export function usefulSeconds(
  from: string,
  to: string,
  timezone: string,
  now: Date,
  schedule: readonly Pick<
    WorkDay,
    'weekday' | 'workMinutes' | 'startsAt' | 'endsAt' | 'lunchStartsAt' | 'lunchEndsAt'
  >[],
  timeOff: readonly { startsOn: string; endsOn: string }[],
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
  const defaults = defaultWorkSchedule();
  let total = 0;
  for (let date = Date.parse(from); date <= Date.parse(to); date += 86_400_000) {
    const day = new Date(date).toISOString().slice(0, 10);
    if (isHolidayOn(holidays, day)) continue;
    if (day > today || timeOff.some((period) => period.startsOn <= day && period.endsOn >= day))
      continue;
    const weekday = weekdays[(new Date(date).getUTCDay() + 6) % 7]!;
    const work =
      schedule.find((row) => row.weekday === weekday) ??
      defaults.find((row) => row.weekday === weekday)!;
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
