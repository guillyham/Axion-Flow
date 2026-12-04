// A custom report consulted on screen, like the built-in reports' results (TimesheetReport.tsx):
// Revisar filtros goes back to the form with the same values; Excel and CSV download the same
// rows (each a run of its own, with the same filters and row cap).
import type { CustomReportExportFormat, CustomReportResult } from '@rr/shared';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from '../../components/icons.js';
import { CustomReportResultTable } from './CustomReportResultTable.js';

type Props = {
  result: CustomReportResult;
  label: string;
  pending: boolean;
  onReview: () => void;
  onExport: (format: CustomReportExportFormat) => void;
};

export function CustomReportResultView({ result, label, pending, onReview, onExport }: Props) {
  const { t } = useTranslation();
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView?.({ block: 'start' });
  }, []);
  return (
    <section
      className="reports__result custom-report__result"
      aria-label={t('reports.custom.result')}
      aria-busy={pending}
    >
      <div className="reports__consultation-header" ref={top}>
        <button className="button button--quiet" disabled={pending} onClick={onReview}>
          {t('reports.custom.review')}
        </button>
        <div className="reports__export-actions">
          {(['xlsx', 'csv'] as const).map((format) => (
            <button
              key={format}
              className="button button--quiet custom-report__icon-button"
              disabled={pending}
              onClick={() => onExport(format)}
            >
              <Download />
              {t(format === 'xlsx' ? 'reports.custom.exportExcel' : 'reports.custom.exportCsv')}
            </button>
          ))}
        </div>
      </div>
      <CustomReportResultTable result={result} label={label} />
    </section>
  );
}
