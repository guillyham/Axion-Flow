// When a scheduled backup is due (backups design, "Running it (worker)"): the schedule is week
// days and a clock time in the company's time zone (`companies.timezone`), and the worker asks for
// the newest such time that has passed. `claimBackupRun` starts a backup for it only when it is
// newer than the last one started, so a slot runs once, and a slot missed while the worker was
// down runs once when it is back (not once per missed slot).
import { backupWeekDays, localDate, type BackupWeekDay } from '@rr/shared';

export type WeekDay = BackupWeekDay;

const DAY_MS = 86_400_000;
/** How far back a slot is looked for: every week day has one within the last seven days. */
const LOOK_BACK_DAYS = 8;

/**
 * The newest scheduled instant at or before `now`, within the last 8 days: on one of `weekDays`
 * (as the local day in `timeZone` reads), at `timeOfDay` (`HH:MM`, or `HH:MM:SS` as the database
 * gives it). Null when no week day is set.
 */
export function latestScheduledSlot(
  weekDays: WeekDay[],
  timeOfDay: string,
  timeZone: string,
  now: Date,
): Date | null {
  if (weekDays.length === 0) return null;
  const minutesOfDay = minutesOf(timeOfDay);
  const today = localDate(now, timeZone);
  for (let daysBack = 0; daysBack < LOOK_BACK_DAYS; daysBack++) {
    const day = dayBefore(today, daysBack);
    if (!weekDays.includes(weekDayOf(day))) continue;
    const slot = instantOfLocalTime(day, minutesOfDay, timeZone);
    if (slot <= now && now.getTime() - slot.getTime() < LOOK_BACK_DAYS * DAY_MS) return slot;
  }
  return null;
}

function minutesOf(timeOfDay: string): number {
  const [hours, minutes] = timeOfDay.split(':').map(Number) as [number, number];
  return hours * 60 + minutes;
}

/** The calendar day (`YYYY-MM-DD`) `count` days before `day`. */
function dayBefore(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - count * DAY_MS).toISOString().slice(0, 10);
}

function weekDayOf(day: string): WeekDay {
  // getUTCDay counts from Sunday; the week days are Monday first.
  return backupWeekDays[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!;
}

/**
 * The instant the clock in `timeZone` shows `minutesOfDay` on `day`. The zone's offset is read
 * at a first guess and then at the result, so a day with a clock change uses the offset in force
 * at that time. A time the clocks skip (spring forward) lands an hour off, on the same day.
 */
function instantOfLocalTime(day: string, minutesOfDay: number, timeZone: string): Date {
  const asIfUtc = Date.parse(`${day}T00:00:00Z`) + minutesOfDay * 60_000;
  const firstGuess = asIfUtc - offsetAt(asIfUtc, timeZone);
  return new Date(asIfUtc - offsetAt(firstGuess, timeZone));
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** How far ahead of UTC the zone's clock is at `at`, in milliseconds. */
function offsetAt(at: number, timeZone: string): number {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(at)).map((part) => [part.type, part.value]),
  );
  const wallClock = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
  );
  return wallClock - Math.floor(at / 60_000) * 60_000;
}
