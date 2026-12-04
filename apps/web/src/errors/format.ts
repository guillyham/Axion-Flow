// How the error registry's screens write a moment: day and time, as people in Brazil read them.
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function formatSeenAt(iso: string): string {
  return dateTime.format(new Date(iso));
}
