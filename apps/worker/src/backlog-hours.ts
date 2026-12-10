// When the search backlog may run (RR_SEARCH_BACKLOG_HOURS).
//
// Why: indexing a large backlog (an import, a model change) keeps the model busy for hours, and on
// a small server that competes with people using the app. The owner chose (2026-12-10) to keep the
// backlog for evenings, nights and weekends; tasks people create or edit are indexed at any hour
// (indexer.ts). The window is read in the company's time zone, like every other day boundary.

export type BacklogHours =
  { kind: 'always' } | { kind: 'window'; startMinute: number; endMinute: number };

const SETTING = 'RR_SEARCH_BACKLOG_HOURS';
const WINDOW = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/u;

function minuteOfDay(hours: string, minutes: string): number | null {
  const hour = Number(hours);
  const minute = Number(minutes);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/** Reads the setting: "always" (or nothing), or a window such as "18:00-07:00". */
export function parseBacklogHours(setting: string | undefined): BacklogHours {
  const value = setting?.trim() ?? '';
  if (value === '' || value === 'always') return { kind: 'always' };
  const match = WINDOW.exec(value);
  const startMinute = match ? minuteOfDay(match[1]!, match[2]!) : null;
  const endMinute = match ? minuteOfDay(match[3]!, match[4]!) : null;
  if (startMinute === null || endMinute === null || startMinute === endMinute) {
    throw new Error(
      `${SETTING} must be "always" or a window such as "18:00-07:00" (got "${value}")`,
    );
  }
  return { kind: 'window', startMinute, endMinute };
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** The weekday and minute of the day an instant falls on in a time zone. */
function localClock(at: Date, timeZone: string): { weekday: string; minute: number } {
  let formatter = clockFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    clockFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return { weekday: part('weekday'), minute: Number(part('hour')) * 60 + Number(part('minute')) };
}

/** Whether the backlog may run at this instant: inside the window, or any time on a weekend. */
export function isBacklogTime(at: Date, hours: BacklogHours, timeZone: string): boolean {
  if (hours.kind === 'always') return true;
  const { weekday, minute } = localClock(at, timeZone);
  if (weekday === 'Sat' || weekday === 'Sun') return true;
  const { startMinute, endMinute } = hours;
  if (startMinute < endMinute) return minute >= startMinute && minute < endMinute;
  // The window crosses midnight, as "18:00-07:00" does.
  return minute >= startMinute || minute < endMinute;
}
