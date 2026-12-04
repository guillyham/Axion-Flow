// A custom report's rows as a table, a hundred to a page, with how many came back and how long
// it took. The run already capped the rows (10,000 for Executar, 100 for Testar).
import type { CustomReportResult } from '@rr/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cellText } from './cellText.js';

export const RESULT_PAGE_SIZE = 100;

function ResultPages({
  page,
  total,
  label,
  onPage,
}: {
  page: number;
  total: number;
  label: string;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / RESULT_PAGE_SIZE));
  if (pages === 1) return null;
  return (
    <nav className="reports__pagination" aria-label={label}>
      <span>
        {t('reports.records', {
          from: (page - 1) * RESULT_PAGE_SIZE + 1,
          to: Math.min(page * RESULT_PAGE_SIZE, total),
          total,
        })}
      </span>
      <button
        type="button"
        className="button button--outline"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        {t('reports.previous')}
      </button>
      <span>{t('reports.page', { page, pages })}</span>
      <button
        type="button"
        className="button button--outline"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        {t('reports.next')}
      </button>
    </nav>
  );
}

export function CustomReportResultTable({
  result,
  label,
}: {
  result: CustomReportResult;
  label: string;
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const firstRow = (page - 1) * RESULT_PAGE_SIZE;
  const rows = result.rows.slice(firstRow, firstRow + RESULT_PAGE_SIZE);
  const summary = t('reports.custom.duration', {
    rows: t('reports.custom.rows', { count: result.rowCount }),
    seconds: (result.durationMilliseconds / 1000).toLocaleString('pt-BR', {
      maximumFractionDigits: 2,
    }),
  });
  return (
    <div className="custom-report__result">
      <p role="status">{summary}</p>
      {result.isTruncated && (
        <p className="custom-report__truncated">
          {t('reports.custom.truncated', { limit: result.rowLimit.toLocaleString('pt-BR') })}
        </p>
      )}
      <div
        className="reports__table-scroll reports__detail-scroll"
        role="region"
        aria-label={label}
        tabIndex={0}
      >
        <table className="reports__table reports__detail custom-report__table" aria-label={label}>
          <thead>
            <tr>
              {result.columns.map((column, index) => (
                <th key={index} scope="col">
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={firstRow + rowIndex}>
                {row.map((cell, column) => {
                  const kind = result.columns[column]?.kind ?? 'text';
                  return (
                    <td key={column} className={kind === 'number' ? 'reports__number' : undefined}>
                      {cellText(cell, kind, t)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {result.rowCount === 0 && <p className="reports__empty">{t('reports.custom.noRows')}</p>}
      </div>
      <ResultPages
        page={page}
        total={result.rowCount}
        label={t('reports.custom.pages')}
        onPage={setPage}
      />
    </div>
  );
}
