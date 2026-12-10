// The Tempo week of the Eu screen (eu-time.html, spec §24): seven days ending on the last one
// shown (today, until the person goes back), their labels, and how each day stands against the
// daily goal. Dates are `YYYY-MM-DD` strings in local time, so no time zone shifts a day.

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** A local date as `YYYY-MM-DD`. */
export function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function toLocalDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

/** The date `days` days after `iso` (before it when negative). */
export function shiftDate(iso: string, days: number): string {
  const date = toLocalDate(iso);
  date.setDate(date.getDate() + days);
  return isoDate(date);
}

/** The seven dates ending on `lastDate`, oldest first. */
export function weekDates(lastDate: string): string[] {
  return [6, 5, 4, 3, 2, 1, 0].map((back) => shiftDate(lastDate, -back));
}

function dayAndMonth(iso: string): { day: number; month: string } {
  const date = toLocalDate(iso);
  return { day: date.getDate(), month: MONTHS[date.getMonth()] ?? '' };
}

/** "21 nov · sáb". */
export function dayLabel(iso: string): string {
  const { day, month } = dayAndMonth(iso);
  return `${day} ${month} · ${weekdayName(iso)}`;
}

/** "sáb". */
export function weekdayName(iso: string): string {
  return WEEKDAYS[toLocalDate(iso).getDay()] ?? '';
}

/** "21 nov". */
export function shortDate(iso: string): string {
  const { day, month } = dayAndMonth(iso);
  return `${day} ${month}`;
}

/** The week ending on `lastDate`: "21 a 27 nov", or "27 nov a 3 dez" across two months. */
export function weekRange(lastDate: string): string {
  const first = dayAndMonth(shiftDate(lastDate, -6));
  const last = dayAndMonth(lastDate);
  if (first.month === last.month) return `${first.day} a ${last.day} ${last.month}`;
  return `${first.day} ${first.month} a ${last.day} ${last.month}`;
}

/** Why a day has no target: the person's time off (Férias), a holiday, or neither. */
export type DayOffReason = 'timeOff' | 'holiday' | null;

/** How a day stands against the goal: what its note under the bar says. */
export type DayStatus =
  | { kind: 'unknown' }
  | { kind: 'off' }
  | { kind: 'timeOff' }
  | { kind: 'today' }
  | { kind: 'under'; missingMinutes: number }
  | { kind: 'met'; percent: number }
  | { kind: 'over'; extraMinutes: number; percent: number | null };

/**
 * `expected`: the saved weekday target (0 on a day off, null while unknown). Overtime counts
 * on a scheduled workday (§15: 8h59 of 8h30 → "+0h29 · 106%"). Zero-target days stay neutral.
 */
export function dayStatus({
  worked,
  expected,
  isToday,
  offReason = null,
}: {
  worked: number;
  expected: number | null;
  goal: number | null;
  isToday: boolean;
  offReason?: DayOffReason;
}): DayStatus {
  // Férias count as the day's requirement met, with or without hours on it (owner, 2026-12-10).
  if (offReason === 'timeOff') return { kind: 'timeOff' };
  if (expected === null) return isToday ? { kind: 'today' } : { kind: 'unknown' };
  if (expected === 0) return { kind: 'off' };
  const percent = expected > 0 ? Math.round((worked / expected) * 100) : null;
  if (worked > expected) return { kind: 'over', extraMinutes: worked - expected, percent };
  if (worked < expected) return { kind: 'under', missingMinutes: expected - worked };
  return { kind: 'met', percent: 100 };
}

/** The column's height at the goal (or at the week's biggest day), in pixels (eu.dc.html). */
const BAR_FULL = 100;
/** The overtime cap above the goal line never grows past this, in pixels. */
const MAX_OVER = 20;

/**
 * How tall a day's column is, in pixels: against the daily target when positive (a red
 * overtime cap above it, as eu.dc.html draws), else against the week's biggest day, so a week
 * without a goal still reads as a bar chart.
 */
export function dayBarHeights({
  worked,
  goal,
  biggestDay,
}: {
  worked: number;
  goal: number | null;
  biggestDay: number;
}): { fill: number; over: number } {
  const scale = goal !== null && goal > 0 ? goal : biggestDay;
  if (!scale || worked <= 0) return { fill: 0, over: 0 };
  const fill = Math.round((Math.min(worked, scale) / scale) * BAR_FULL);
  if (goal === null || goal <= 0 || worked <= goal) return { fill, over: 0 };
  const over = Math.min(MAX_OVER, Math.round(((worked - goal) / goal) * BAR_FULL));
  return { fill, over };
}
