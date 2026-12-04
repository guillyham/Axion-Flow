// When something happened, as the task screen writes it: "hoje 11:05", "ontem 18:40", "25/11 11:02"
// in Registro and Comentários (task.dc.html), and "há 3 segundos" for "Salvo há …".

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dayMonth = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
const dayMonthYear = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const relative = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });

/** The day as "today", "yesterday" (for the caller to translate) or a pt-BR date, and the time. */
export type DayAndTime = { day: 'today' | 'yesterday' | string; time: string };

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Whether two instants fall on the same calendar day on this device's clock, as Registro shows. */
export function isSameLocalDay(firstIso: string, secondIso: string): boolean {
  return startOfDay(new Date(firstIso)) === startOfDay(new Date(secondIso));
}

export function dayAndTime(iso: string, now: Date): DayAndTime {
  const date = new Date(iso);
  const daysAgo = Math.round((startOfDay(now) - startOfDay(date)) / DAY);
  let day: string;
  if (daysAgo === 0) day = 'today';
  else if (daysAgo === 1) day = 'yesterday';
  else if (date.getFullYear() === now.getFullYear()) day = dayMonth.format(date);
  else day = dayMonthYear.format(date);
  return { day, time: time.format(date) };
}

/** "há 3 segundos", "há 20 minutos"…; "agora" under a second or a little in the future. */
export function savedAgo(iso: string, now: Date): string {
  const elapsed = now.getTime() - new Date(iso).getTime();
  if (elapsed < SECOND) return relative.format(0, 'second');
  if (elapsed < MINUTE) return relative.format(-Math.floor(elapsed / SECOND), 'second');
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), 'minute');
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), 'hour');
  return relative.format(-Math.floor(elapsed / DAY), 'day');
}
