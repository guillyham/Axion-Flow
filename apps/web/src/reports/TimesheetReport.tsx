// A paged consultation of the same detail columns and justifications as the spreadsheet.
import type { TimesheetReport } from '@rr/shared';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { reportDuration, reportHours } from './period.js';

type Props = {
  report: TimesheetReport;
  /** Each line's hours as 2h 14m 50s instead of 2,247222. */
  formatHours: boolean;
  pending: boolean;
  onReview: () => void;
  onPage: (page: number, justificationPage: number) => void;
  onExport: (format: 'xlsx' | 'pdf') => void;
};
const dateText = (day: string) => day.split('-').reverse().join('/');

function DetailTable({
  columns,
  rows,
  label,
  dateColumn,
  hoursColumn,
  formatHours = false,
}: {
  columns: string[];
  rows: (string | number | null)[][];
  label: string;
  dateColumn: number;
  hoursColumn?: number;
  formatHours?: boolean;
}) {
  const { t } = useTranslation();
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [rows]);
  const display = (cell: string | number | null, column: number) => {
    if (cell === null || cell === '') return '—';
    if (column === dateColumn && typeof cell === 'string') return dateText(cell);
    if (column === hoursColumn && typeof cell === 'number')
      return formatHours
        ? reportHours(cell)
        : cell.toLocaleString('pt-BR', { maximumFractionDigits: 6 });
    return cell;
  };
  return (
    <div
      className="reports__table-scroll reports__detail-scroll"
      ref={viewport}
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table
        className={`reports__table reports__detail${columns.length === 18 ? ' reports__detail--timesheet' : ''}`}
        aria-label={label}
      >
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th
                key={column}
                scope="col"
                className={index === 8 || index === 10 ? 'reports__wide-column' : undefined}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td key={column} className={column === hoursColumn ? 'reports__number' : undefined}>
                  {display(cell, column)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && (
        <p role="status" className="reports__empty">
          {t('reports.empty')}
        </p>
      )}
    </div>
  );
}

function ReportPages({
  page,
  total,
  size,
  label,
  pending,
  onPage,
}: {
  page: number;
  total: number;
  size: number;
  label: string;
  pending: boolean;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <nav className="reports__pagination" aria-label={label}>
      <span>
        {t('reports.records', {
          from: total ? (page - 1) * size + 1 : 0,
          to: Math.min(page * size, total),
          total,
        })}
      </span>
      <button
        className="button button--quiet"
        disabled={pending || page <= 1}
        onClick={() => onPage(page - 1)}
      >
        {t('reports.previous')}
      </button>
      <span>{t('reports.page', { page, pages })}</span>
      <button
        className="button button--quiet"
        disabled={pending || page >= pages}
        onClick={() => onPage(page + 1)}
      >
        {t('reports.next')}
      </button>
    </nav>
  );
}

export function TimesheetReportView({
  report,
  formatHours,
  pending,
  onReview,
  onPage,
  onExport,
}: Props) {
  const { t } = useTranslation();
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView({ block: 'start' });
  }, []);
  return (
    <>
      <section className="reports__result" aria-label={t('reports.timesheet')} aria-busy={pending}>
        <div className="reports__applied" ref={top}>
          <p>
            {t('reports.applied')}: {report.filterLabels.join(', ')}
          </p>
          <button className="button button--quiet" disabled={pending} onClick={onReview}>
            {t('reports.review')}
          </button>
        </div>
        <div className="reports__consultation-header">
          <div>
            <p>{t('reports.range', { from: dateText(report.from), to: dateText(report.to) })}</p>
            <strong>
              {t('reports.totalHours')}: {reportDuration(report.totalSeconds)}
            </strong>
          </div>
          <div className="reports__export-actions">
            <button
              className="button button--quiet"
              disabled={pending}
              onClick={() => onExport('xlsx')}
            >
              {t('reports.exportExcel')}
            </button>
            <button
              className="button button--quiet"
              disabled={pending}
              onClick={() => onExport('pdf')}
            >
              {t('reports.exportPdf')}
            </button>
          </div>
        </div>
        <DetailTable
          columns={report.columns}
          rows={report.rows}
          label={t('reports.timesheet')}
          dateColumn={12}
          hoursColumn={13}
          formatHours={formatHours}
        />
        <ReportPages
          page={report.page}
          total={report.totalRows}
          size={report.pageSize}
          label={t('reports.timesheetPages')}
          pending={pending}
          onPage={(page) => onPage(page, report.justificationPage)}
        />
        <h3>{t('reports.justifications')}</h3>
        <DetailTable
          columns={report.justificationColumns}
          rows={report.justifications}
          label={t('reports.justifications')}
          dateColumn={0}
        />
        <ReportPages
          page={report.justificationPage}
          total={report.totalJustifications}
          size={report.pageSize}
          label={t('reports.justificationPages')}
          pending={pending}
          onPage={(page) => onPage(report.page, page)}
        />
      </section>
    </>
  );
}
