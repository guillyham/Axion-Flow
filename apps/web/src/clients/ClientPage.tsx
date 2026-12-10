// A client's page (`/clientes/$clientId`): "Todos os clientes › <cliente>", the client's name, and
// its projects as Todos os projetos lists them (ProjectsList.tsx, kept to the client). Each
// project opens its page, whose breadcrumb leads back here. A client the person cannot see is a
// 404, shown as the shared not-found screen (routes/not-found.tsx). The page draws at once: the
// breadcrumb, a placeholder for the name until the client comes, and the projects' list with its
// own placeholders (owner request 2026-12-10).
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api.js';
import { AppShell } from '../components/AppShell.js';
import { PlaceholderText } from '../components/LoadingPlaceholder.js';
import { listViewFrom, listViewSearch, type ProjectListView } from '../projects/listSearch.js';
import { ProjectsList } from '../projects/ProjectsList.js';
import { clientQuery, meQuery } from '../queries.js';
import { NotFoundScreen } from '../routes/not-found.js';

export function ClientPage() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const { clientId } = useParams({ from: '/authed/clientes/$clientId' });
  const view = listViewFrom(useSearch({ from: '/authed/clientes/$clientId' }));
  const navigate = useNavigate();
  const client = useQuery(clientQuery(clientId));
  const onView = useCallback(
    (next: ProjectListView) =>
      void navigate({
        to: '/clientes/$clientId',
        params: { clientId },
        search: listViewSearch(next),
        replace: true,
      }),
    [navigate, clientId],
  );

  if (client.error instanceof ApiError && client.error.status === 404) {
    return <NotFoundScreen subject={{ kind: 'client' }} />;
  }
  return (
    <AppShell me={me}>
      <main className="page project-page">
        {client.isError && (
          <p className="error-text" role="alert">
            {t('app.error')}
          </p>
        )}
        {!client.isError && (
          <>
            <div className="project-page__header client-page__header">
              <nav className="breadcrumb" aria-label={t('projects.page.breadcrumb')}>
                <ol>
                  <li>
                    <Link to="/clientes" className="breadcrumb__link">
                      {t('projects.page.allClients')}
                    </Link>
                  </li>
                  <li aria-current="page">{client.data?.name ?? '…'}</li>
                </ol>
              </nav>
              <h1 className="page-title project-page__title">
                {client.data?.name ?? <PlaceholderText width="wide" />}
                {client.data?.isActive === false && (
                  <span className="project-page__closed">{t('clients.page.inactive')}</span>
                )}
              </h1>
            </div>
            <ProjectsList view={view} clientId={clientId} onView={onView} />
          </>
        )}
      </main>
    </AppShell>
  );
}
