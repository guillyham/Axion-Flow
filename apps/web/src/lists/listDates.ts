// How the project pages write dates: "19/10/2026" for a day, "18/11/2026 09:56" for a moment, in
// the person's own time zone (the browser's).

const dayFormat = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const momentFormat = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** A day as the API sends it (`2026-10-19`): no time zone to move it. */
export function formatDay(day: string): string {
  const [year, month, date] = day.split('-');
  return `${date}/${month}/${year}`;
}

/** The day of a moment (an ISO time), where the person is. */
export function formatMomentDay(iso: string): string {
  return dayFormat.format(new Date(iso));
}

/** A moment with its time ("18/11/2026 09:56"). */
export function formatMoment(iso: string): string {
  return momentFormat.format(new Date(iso)).replace(',', '');
}
