// Dates on the task screen. "Início desejado" and "Entrega desejada" keep only the day, while the
// API stores a moment (ISO date-time). The chips show the day as the prototype writes it
// ("30/11, seg"), and the day picker lays a month out in weeks from Sunday, as Brazil's calendars do.

export type Day = { year: number; month: number; day: number };
/** `month` counts from 0, as `Date` does. */
export type Month = { year: number; month: number };

const DAYS_IN_WEEK = 7;
const dayMonth = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
const shortWeekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });

/** "30/11, seg": the day and the short weekday, without the dot pt-BR puts after it. */
export function dayChip(iso: string): string {
  const date = new Date(iso);
  const weekday = shortWeekday.format(date).replace('.', '');
  return `${dayMonth.format(date)}, ${weekday}`;
}

/** The local calendar day a stored moment falls on. */
export function localDay(iso: string): Day {
  const date = new Date(iso);
  return { year: date.getFullYear(), month: date.getMonth(), day: date.getDate() };
}

/**
 * The moment to store for a picked day: local noon, so the day reads the same in every Brazilian
 * time zone (midnight would fall on the day before one zone west).
 */
export function isoFromDay({ year, month, day }: Day): string {
  return new Date(year, month, day, 12).toISOString();
}

/** The month's days in weeks from Sunday; null where a week has no day of this month. */
export function monthGrid({ year, month }: Month): (number | null)[][] {
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = Array.from({ length: firstWeekday }, () => null);
  for (let day = 1; day <= daysInMonth; day++) cells.push(day);
  while (cells.length % DAYS_IN_WEEK !== 0) cells.push(null);

  const weeks: (number | null)[][] = [];
  for (let start = 0; start < cells.length; start += DAYS_IN_WEEK) {
    weeks.push(cells.slice(start, start + DAYS_IN_WEEK));
  }
  return weeks;
}

/** The month `by` months before (negative) or after. */
export function shiftMonth({ year, month }: Month, by: number): Month {
  const shifted = new Date(year, month + by, 1);
  return { year: shifted.getFullYear(), month: shifted.getMonth() };
}

const DATE_FIELD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The value of an `<input type="date">` (the bulk dialog's dates) for a stored moment, or ''. */
export function dateInputValue(iso: string | null): string {
  if (iso === null) return '';
  const { year, month, day } = localDay(iso);
  const twoDigits = (n: number) => String(n).padStart(2, '0');
  return `${year}-${twoDigits(month + 1)}-${twoDigits(day)}`;
}

/** The moment to store for a date field's value (local noon); null when empty or not a real day. */
export function isoFromDateInput(value: string): string | null {
  const match = DATE_FIELD.exec(value);
  if (!match) return null;
  const picked = { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) };
  const iso = isoFromDay(picked);
  const stored = localDay(iso);
  const isRealDay = stored.month === picked.month && stored.day === picked.day;
  return isRealDay ? iso : null;
}
