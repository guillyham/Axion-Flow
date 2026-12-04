// Use the company's time zone when showing the date of recorded evidence.
export function askDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone }).format(new Date(iso));
}
