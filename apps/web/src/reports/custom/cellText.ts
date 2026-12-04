// How a custom report's cell reads on screen: dates as dd/mm/aaaa, numbers with a decimal comma
// (no thousands dots, so a task number reads as itself), booleans as Sim/Não, nothing as a dash.
// Downloads keep the values themselves (apps/api/src/reports/custom-report-export.ts).
import type { CustomReportCell, CustomReportColumnKind } from '@rr/shared';
import type { TFunction } from 'i18next';

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}:\d{2}))?/;

function dateText(text: string, withTime: boolean): string {
  const match = DATE.exec(text);
  if (!match) return text;
  const [, year, month, day, time] = match;
  const date = `${day}/${month}/${year}`;
  return withTime && time ? `${date} ${time}` : date;
}

export function cellText(
  cell: CustomReportCell,
  kind: CustomReportColumnKind,
  t: TFunction,
): string {
  if (cell === null || cell === '') return '—';
  if (typeof cell === 'boolean') return cell ? t('reports.custom.yes') : t('reports.custom.no');
  if (kind === 'number') return String(cell).replace('.', ',');
  if (kind === 'date' && typeof cell === 'string') return dateText(cell, false);
  if (kind === 'timestamp' && typeof cell === 'string') return dateText(cell, true);
  return String(cell);
}
