// Report catalogue and both real report screens; generation uses a fixed server-side snapshot.
// The catalogue also holds the custom reports (custom/), for people with `reports.custom`: Criar
// novo beside the heading and one card per saved report.
import { useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HoursReport, ReportFilters, ReportOptions, TimesheetReport } from '@rr/shared';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { api } from '../api.js';
import { AppShell } from '../components/AppShell.js';
import { can } from '../permissions/can.js';
import { meQuery } from '../queries.js';
import { ReportFilterForm, type ReportFormat } from './ReportFilters.js';
import { HoursReportView } from './HoursReport.js';
import { TimesheetReportView } from './TimesheetReport.js';
import { downloadHoursReport, downloadTimesheet } from './downloadTimesheet.js';
import { periodDates, type ReportPeriod } from './period.js';
import { CreateCustomReportAction, CustomReportCards } from './custom/CustomReportCatalogue.js';

type ReportKind = 'timesheet' | 'hours';

/** The filter form of a built-in report and, once generated, its result in the form's place. */
export function ReportForm({ kind, options }: { kind: ReportKind; options: ReportOptions }) {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<ReportFilters>({
    ...periodDates('last7', options.today),
    tagIds: [],
  });
  const [period, setPeriod] = useState<ReportPeriod>('last7');
  const [groupTasks, setGroupTasks] = useState(false);
  const [formatHours, setFormatHours] = useState(false);
  const [format, setFormat] = useState<ReportFormat>('screen');
  const [report, setReport] = useState<HoursReport | null>(null);
  const [timesheet, setTimesheet] = useState<TimesheetReport | null>(null);
  const [exported, setExported] = useState(false);
  const timesheetFilters = { ...filters, groupTasks };
  const exportChoices = { ...timesheetFilters, formatHours };
  const generate = useMutation({
    mutationFn: async ({
      page = 1,
      justificationPage = 1,
    }: { page?: number; justificationPage?: number } = {}) => {
      setExported(false);
      if (kind === 'hours') {
        if (format === 'screen') {
          setReport(await api.hoursReport(filters));
          return;
        }
        await downloadHoursReport(filters, format, period);
        setExported(true);
        return;
      }
      if (format === 'screen') {
        setTimesheet(await api.timesheetReport(timesheetFilters, page, justificationPage));
        return;
      }
      await downloadTimesheet(exportChoices, format, period);
      setExported(true);
    },
  });
  const exportFile = useMutation({
    mutationFn: async (value: 'xlsx' | 'pdf') => {
      setExported(false);
      await downloadTimesheet(exportChoices, value, period);
      setExported(true);
    },
  });
  const review = () => {
    setTimesheet(null);
    setReport(null);
    setExported(false);
    generate.reset();
    exportFile.reset();
  };
  return (
    <>
      {report ? (
        <HoursReportView report={report} onReview={review} />
      ) : timesheet ? (
        <TimesheetReportView
          report={timesheet}
          formatHours={formatHours}
          pending={generate.isPending || exportFile.isPending}
          onReview={review}
          onPage={(page, justificationPage) => generate.mutate({ page, justificationPage })}
          onExport={(value) => exportFile.mutate(value)}
        />
      ) : (
        <>
          <ReportFilterForm
            options={options}
            filters={filters}
            onChange={(value) => {
              setFilters(value);
              setExported(false);
              generate.reset();
            }}
            period={period}
            onPeriod={setPeriod}
            groupTasks={groupTasks}
            onGroupTasks={(value) => {
              setGroupTasks(value);
              setExported(false);
              generate.reset();
            }}
            formatHours={formatHours}
            onFormatHours={(value) => {
              setFormatHours(value);
              setExported(false);
            }}
            timesheet={kind === 'timesheet'}
            format={format}
            onFormat={(value) => {
              setFormat(value);
              setExported(false);
            }}
            pending={generate.isPending}
            onGenerate={() => generate.mutate({})}
          />
        </>
      )}
      {generate.error && (
        <p className="error-text" role="alert">
          {generate.error.message}
        </p>
      )}
      {exportFile.error && (
        <p className="error-text" role="alert">
          {exportFile.error.message}
        </p>
      )}
      {exported && <p role="status">{t('reports.exported')}</p>}
    </>
  );
}

export function ReportsScreen({ kind }: { kind?: ReportKind }) {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const allowed = can(me, 'reports.company');
  const allowedCustom = can(me, 'reports.custom');
  const options = useQuery({
    queryKey: ['reports', 'options'],
    queryFn: api.reportOptions,
    enabled: allowed && !!kind,
  });
  const allowedHere = kind ? allowed : allowed || allowedCustom;
  return (
    <AppShell me={me}>
      <main className="page reports">
        {kind ? (
          <h1 className="page-title">
            {t(kind === 'hours' ? 'reports.hours' : 'reports.timesheet')}
          </h1>
        ) : (
          <div className="reports__heading">
            <h1 className="page-title">{t('reports.title')}</h1>
            {allowedCustom && <CreateCustomReportAction />}
          </div>
        )}
        {!allowedHere ? (
          <p role="alert">{t('reports.forbidden')}</p>
        ) : !kind ? (
          <>
            <div className="reports__catalogue">
              {allowed && (
                <article className="reports__card">
                  <div className="reports__illustration" aria-hidden="true">
                    ▦
                  </div>
                  <h2>{t('reports.spreadsheets')}</h2>
                  <p>{t('reports.spreadsheetsDescription')}</p>
                  <Link
                    className="button"
                    to="/relatorios/planilhas"
                    aria-label={t('reports.openSpreadsheets')}
                  >
                    {t('reports.open')}
                  </Link>
                </article>
              )}
              {allowed && (
                <article className="reports__card">
                  <div className="reports__illustration" aria-hidden="true">
                    ◷
                  </div>
                  <h2>{t('reports.hours')}</h2>
                  <p>{t('reports.hoursDescription')}</p>
                  <Link
                    className="button"
                    to="/relatorios/horas-por-projeto"
                    aria-label={t('reports.openHours')}
                  >
                    {t('reports.open')}
                  </Link>
                </article>
              )}
              {allowedCustom && <CustomReportCards />}
            </div>
          </>
        ) : options.isError ? (
          <p className="error-text" role="alert">
            {options.error.message}
          </p>
        ) : !options.data ? (
          <LoadingPlaceholder rows={4} />
        ) : (
          <ReportForm key={kind} kind={kind} options={options.data} />
        )}
      </main>
    </AppShell>
  );
}
