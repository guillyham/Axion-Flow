// /relatorios/personalizados/novo and /relatorios/personalizados/$reportId/editar: the editor with
// the views beside it. Saving a new report goes back to the catalogue, where it is a card; saving
// a change goes back to the report's filter screen.
import type { CustomReportViews } from '@rr/shared';
import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../../components/LoadingPlaceholder.js';
import { api, ApiError } from '../../api.js';
import { AppShell } from '../../components/AppShell.js';
import { can } from '../../permissions/can.js';
import { meQuery } from '../../queries.js';
import { NotFoundScreen } from '../../routes/not-found.js';
import { CustomReportEditor, type CustomReportDraft } from './CustomReportEditor.js';
import {
  customReportKeys,
  customReportListQuery,
  customReportQuery,
  reloadSavedCustomReport,
} from './queries.js';
import { Unavailable } from './Unavailable.js';
import { ViewDictionary } from './ViewDictionary.js';

const EMPTY_DRAFT: CustomReportDraft = { name: '', description: '', sql: '' };

function Dictionary({ isReady }: { isReady: boolean }) {
  const views = useQuery({
    queryKey: customReportKeys.views,
    queryFn: api.customReportViews,
    enabled: isReady,
    staleTime: Infinity,
  });
  const list: CustomReportViews['views'] | null = views.data?.views ?? null;
  return <ViewDictionary views={list} />;
}

export function CustomReportEditorScreen({ reportId }: { reportId?: string }) {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const allowed = can(me, 'reports.custom');
  const list = useQuery({ ...customReportListQuery, enabled: allowed });
  const saved = useQuery({
    ...customReportQuery(reportId ?? ''),
    enabled: allowed && reportId !== undefined,
  });

  const isMissing = saved.error instanceof ApiError && saved.error.status === 404;
  if (!allowed || isMissing) return <NotFoundScreen subject={{ kind: 'page' }} />;

  const availability = list.data?.availability ?? null;
  const save = async (draft: CustomReportDraft) => {
    const body = { name: draft.name, description: draft.description, sql: draft.sql };
    const stored =
      reportId === undefined
        ? await api.createCustomReport(body)
        : await api.updateCustomReport(reportId, body);
    await reloadSavedCustomReport(queryClient, stored.id);
    if (reportId === undefined) await navigate({ to: '/relatorios' });
    else await navigate({ to: '/relatorios/personalizados/$reportId', params: { reportId } });
  };
  const initial = saved.data
    ? { name: saved.data.name, description: saved.data.description, sql: saved.data.sql }
    : EMPTY_DRAFT;
  const isLoading = reportId !== undefined && !saved.data;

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
            <li aria-current="page">
              {t(reportId ? 'reports.custom.editTitle' : 'reports.custom.newTitle')}
            </li>
          </ol>
        </nav>
        <h1 className="page-title">
          {t(reportId ? 'reports.custom.editTitle' : 'reports.custom.newTitle')}
        </h1>
        <p className="custom-report__notice">{t('reports.custom.companyWide')}</p>
        {availability && <Unavailable availability={availability} />}
        {saved.isError && !isMissing && (
          <p className="error-text" role="alert">
            {saved.error.message}
          </p>
        )}
        {isLoading ? (
          !saved.isError && <LoadingPlaceholder rows={4} />
        ) : (
          <CustomReportEditor
            key={saved.data?.id ?? 'new'}
            initial={initial}
            canRun={availability === 'ready'}
            onTest={api.testCustomReport}
            onSave={save}
            dictionary={<Dictionary isReady={availability === 'ready'} />}
          />
        )}
      </main>
    </AppShell>
  );
}
