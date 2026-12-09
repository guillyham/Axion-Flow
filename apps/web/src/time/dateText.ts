// How a day reads where room is short but the year still matters: "23/05/25" (dd/mm/aa), in the
// person's own time zone (the browser's). The task screen's creation date and its Início and
// Entrega use it (owner request 2026-12-09): with years of tasks imported from Runrun.it, a day
// without its year was ambiguous. Longer lists write the full year (lists/listDates.ts).

const shortDay = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
});
const shortWeekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });

/** "23/05/25": the day a moment (an ISO time) falls on. */
export function shortDate(iso: string): string {
  return shortDay.format(new Date(iso));
}

const shortTime = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** "03/12/26 16:02": the day and the minute of a moment, for when something happened. */
export function shortDateTime(iso: string): string {
  return `${shortDate(iso)} ${shortTime.format(new Date(iso))}`;
}

/** "30/05/25, sex": the day and the short weekday, without the dot pt-BR puts after it. */
export function shortDateWithWeekday(iso: string): string {
  const weekday = shortWeekday.format(new Date(iso)).replace('.', '');
  return `${shortDate(iso)}, ${weekday}`;
}
