// /relatorios/personalizados/$reportId: a saved custom report's filter screen, like Timesheet Por
// Cliente's (docs/reports.md, "Filtros"). The filters come from the SQL's WHERE, starting at the
// SQL's own values; Consultar shows the rows, Excel and CSV download them. Editar SQL opens the
// editor.
import type {
  CustomReportFilterValues,
  CustomReportFilters,
  CustomReportResponse,
  CustomReportResult,
} from '@rr/shared';
import { useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder, PlaceholderText } from '../../components/LoadingPlaceholder.js';
import { api, ApiError } from '../../api.js';
import { AppShell } from '../../components/AppShell.js';
import { Pencil } from '../../components/icons.js';
import { can } from '../../permissions/can.js';
import { meQuery } from '../../queries.js';
import { NotFoundScreen } from '../../routes/not-found.js';
import { saveDownload } from '../downloadTimesheet.js';
import { CustomReportFilterForm, type CustomReportFormat } from './CustomReportFilterForm.js';
import { CustomReportResultView } from './CustomReportResultView.js';
import { defaultFilterValues } from './filterValues.js';
import { customReportFiltersQuery, customReportListQuery, customReportQuery } from './queries.js';
import { QueryError } from './QueryError.js';
import { Unavailable } from './Unavailable.js';

function FiltersAndResult({
  report,
  screen,
  canRun,
}: {
  report: CustomReportResponse;
  screen: CustomReportFilters;
  canRun: boolean;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<CustomReportFilterValues>(() =>
    defaultFilterValues(screen.filters),
  );
  const [format, setFormat] = useState<CustomReportFormat>('screen');
  const [result, setResult] = useState<CustomReportResult | null>(null);
  const [exported, setExported] = useState(false);
  const download = async (value: 'xlsx' | 'csv') => {
    setExported(false);
    await saveDownload(await api.exportCustomReport(report.id, value, values));
    setExported(true);
  };
  const consult = useMutation({
    mutationFn: async () => {
      if (format === 'screen') {
        setResult(await api.runCustomReport(report.id, values));
        return;
      }
      await download(format);
    },
  });
  const exportFile = useMutation({ mutationFn: download });
  const pending = consult.isPending || exportFile.isPending;
  const error = consult.error ?? exportFile.error;
  return (
    <>
      {result ? (
        <CustomReportResultView
          result={result}
          label={report.name}
          pending={pending}
          onReview={() => {
            setResult(null);
            setExported(false);
            consult.reset();
            exportFile.reset();
          }}
          onExport={(value) => exportFile.mutate(value)}
        />
      ) : (
        <CustomReportFilterForm
          screen={screen}
          values={values}
          onChange={(next) => {
            setValues(next);
            setExported(false);
            consult.reset();
          }}
          onRestore={() => setValues(defaultFilterValues(screen.filters))}
          format={format}
          onFormat={(next) => {
            setFormat(next);
            setExported(false);
          }}
          canRun={canRun}
          pending={pending}
          onSubmit={() => consult.mutate()}
        />
      )}
      {error && <QueryError error={error} sql={report.sql} />}
      {exported && <p role="status">{t('reports.custom.exported')}</p>}
    </>
  );
}

export function CustomReportFilterScreen({ reportId }: { reportId: string }) {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const allowed = can(me, 'reports.custom');
  const report = useQuery({ ...customReportQuery(reportId), enabled: allowed });
  const filters = useQuery({ ...customReportFiltersQuery(reportId), enabled: allowed });
  const list = useQuery({ ...customReportListQuery, enabled: allowed });

  const isMissing = report.error instanceof ApiError && report.error.status === 404;
  if (!allowed || isMissing) return <NotFoundScreen subject={{ kind: 'page' }} />;
  const availability = list.data?.availability ?? null;
  const loadError = report.error ?? filters.error;

  return (
    <AppShell me={me}>
      <main className="page reports custom-report">
        <nav className="breadcrumb" aria-label={t('reports.breadcrumb')}>
          <ol>
            <li>
              <Link to="/relatorios" className="breadcrumb__link">
                {t('reports.custom.back')}
              </Link>
            </li>
            <li aria-current="page">{report.data?.name ?? '…'}</li>
          </ol>
        </nav>
        <div className="reports__heading">
          <h1 className="page-title">{report.data?.name ?? <PlaceholderText width="wide" />}</h1>
          <Link
            className="button button--outline custom-report__icon-button"
            to="/relatorios/personalizados/$reportId/editar"
            params={{ reportId }}
          >
            <Pencil />
            {t('reports.custom.editSql')}
          </Link>
        </div>
        {report.data?.description && (
          <p className="custom-report__muted">{report.data.description}</p>
        )}
        {availability && <Unavailable availability={availability} />}
        {loadError ? (
          <p className="error-text" role="alert">
            {loadError.message}
          </p>
        ) : !report.data || !filters.data ? (
          <LoadingPlaceholder rows={4} />
        ) : (
          <FiltersAndResult
            report={report.data}
            screen={filters.data}
            canRun={availability === 'ready'}
          />
        )}
      </main>
    </AppShell>
  );
}
