// Count timer activation only inside saved working windows, in the company's time zone.
// Keep the original activation/day boundaries for the audit trail, including zero-count days.
import { splitAtMidnights, wholeSecondsBetween, type DayPiece } from './time.js';
import { weekdays, type WorkDay } from './schemas/work-schedule.js';
import { isHolidayOn, type HolidayDay } from './holidays.js';

export type TimerSchedule = {
  timeZone: string;
  /** No saved schedule: no shift restriction yet. A saved day without clock times is unrestricted. */
  days: readonly WorkDay[] | null;
  timeOff: readonly { startsOn: string; endsOn: string }[];
  holidays?: readonly HolidayDay[];
};
type Window = { from: number; to: number };
const formatters = new Map<string, Intl.DateTimeFormat>();

function offsetAt(at: number, zone: string): number {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(at)).map((part) => [part.type, part.value]),
  );
  const local = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return local - Math.floor(at / 1000) * 1000;
}

/** Each local day has at most one modern UTC-offset transition. Split it before mapping clocks:
 * both occurrences of a repeated hour count, and a skipped hour never creates imaginary time. */
function offsetWindows(from: number, to: number, zone: string): (Window & { offset: number })[] {
  const offset = offsetAt(from, zone);
  if (to <= from || offsetAt(to - 1, zone) === offset) return [{ from, to, offset }];
  let low = from;
  let high = to;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (offsetAt(middle, zone) === offset) low = middle;
    else high = middle;
  }
  return [
    { from, to: high, offset },
    { from: high, to, offset: offsetAt(high, zone) },
  ];
}

function clockMilliseconds(clock: string): number {
  return (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))) * 60_000;
}

function workWindows(piece: DayPiece, schedule: TimerSchedule): Window[] {
  const day = piece.workedOn;
  if (isHolidayOn(schedule.holidays ?? [], day)) return [];
  if (schedule.timeOff.some((period) => period.startsOn <= day && period.endsOn >= day)) return [];
  const weekday = weekdays[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!;
  const work = schedule.days?.find((item) => item.weekday === weekday);
  if (work && work.workMinutes === 0) return [];
  const from = piece.startedAt.getTime();
  const to = piece.endedAt.getTime();
  if (!work?.startsAt || !work.endsAt) return [{ from, to }];
  const start = clockMilliseconds(work.startsAt);
  const end = clockMilliseconds(work.endsAt);
  const slots =
    work.lunchStartsAt && work.lunchEndsAt
      ? [
          [start, clockMilliseconds(work.lunchStartsAt)],
          [clockMilliseconds(work.lunchEndsAt), end],
        ]
      : [[start, end]];
  const midnight = Date.parse(`${day}T00:00:00Z`);
  return offsetWindows(from, to, schedule.timeZone).flatMap((window) =>
    slots.flatMap(([startClock, endClock]) => {
      const overlapStart = Math.max(from, window.from, midnight + startClock! - window.offset);
      const overlapEnd = Math.min(to, window.to, midnight + endClock! - window.offset);
      return overlapStart < overlapEnd ? [{ from: overlapStart, to: overlapEnd }] : [];
    }),
  );
}

export function scheduledTimerPieces(
  startedAt: Date,
  endedAt: Date,
  schedule: TimerSchedule,
): DayPiece[] {
  const end = new Date(Math.max(startedAt.getTime(), endedAt.getTime()));
  return splitAtMidnights(startedAt, end, schedule.timeZone).map((piece) => ({
    ...piece,
    durationSeconds: workWindows(piece, schedule).reduce(
      (total, window) => total + wholeSecondsBetween(new Date(window.from), new Date(window.to)),
      0,
    ),
  }));
}

/** A small public projection: no other person's weekly schedule or time-off details leave the API.
 * Clients tick only up to countingUntil and refresh at nextChangeAt to resume automatically. */
export function projectTimer(startedAt: Date, now: Date, schedule: TimerSchedule) {
  if (now < startedAt)
    return {
      seconds: 0,
      asOf: now.toISOString(),
      countingUntil: null,
      nextChangeAt: startedAt.toISOString(),
    };
  const nextDay = new Date(now.getTime() + 26 * 3600_000);
  const next = splitAtMidnights(now, nextDay, schedule.timeZone)
    .flatMap((piece) => workWindows(piece, schedule))
    .find((window) => window.to > now.getTime());
  const counting = next?.from === now.getTime();
  return {
    seconds: scheduledTimerPieces(startedAt, now, schedule).reduce(
      (total, piece) => total + piece.durationSeconds,
      0,
    ),
    asOf: now.toISOString(),
    countingUntil: counting ? new Date(next!.to).toISOString() : null,
    nextChangeAt: next ? new Date(counting ? next.to : next.from).toISOString() : null,
  };
}
