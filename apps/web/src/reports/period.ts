// Report periods use company calendar dates, never the browser's UTC offset.
import { reportPeriod, type ReportPeriod } from '@rr/shared';

export type { ReportPeriod };
export { reportDuration, reportHours, reportPercentage } from '@rr/shared';
export const reportPeriods: ReportPeriod[] = reportPeriod.options;
export function shiftDay(day: string, count: number): string {
  return new Date(Date.parse(day) + count * 86_400_000).toISOString().slice(0, 10);
}
export function periodDates(period: ReportPeriod, today: string): { from: string; to: string } {
  const monthStart = `${today.slice(0, 7)}-01`;
  const monday = shiftDay(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  switch (period) {
    case 'yesterday':
      return { from: shiftDay(today, -1), to: shiftDay(today, -1) };
    case 'last7':
      return { from: shiftDay(today, -6), to: today };
    case 'last30':
      return { from: shiftDay(today, -29), to: today };
    case 'thisWeek':
      return { from: monday, to: today };
    case 'lastWeek':
      return { from: shiftDay(monday, -7), to: shiftDay(monday, -1) };
    case 'thisMonth':
      return { from: monthStart, to: today };
    case 'lastMonth':
      return { from: `${shiftDay(monthStart, -1).slice(0, 7)}-01`, to: shiftDay(monthStart, -1) };
    default:
      return { from: today, to: today };
  }
}
