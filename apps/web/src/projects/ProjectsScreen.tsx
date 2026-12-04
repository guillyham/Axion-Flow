// Empresa › Projetos: Todos os projetos, every project the person can see (GET /projects/summaries),
// in the Fluxo list style (ProjectsList.tsx). Novo projeto is for people
// with the "clientes e projetos" switch. The view lives in the address (listSearch.ts).
import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppShell } from '../components/AppShell.js';
import { can } from '../permissions/can.js';
import { meQuery } from '../queries.js';
import { listViewFrom, listViewSearch, type ProjectListView } from './listSearch.js';
import { NewProjectDialog } from './NewProjectDialog.js';
import { ProjectsList } from './ProjectsList.js';

export function ProjectsScreen() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const view = listViewFrom(useSearch({ from: '/authed/projetos' }));
  const navigate = useNavigate();
  const [isCreating, setIsCreating] = useState(false);
  const onView = useCallback(
    (next: ProjectListView) =>
      void navigate({ to: '/projetos', search: listViewSearch(next), replace: true }),
    [navigate],
  );

  return (
    <AppShell me={me}>
      <main className="page projects-page">
        <div className="projects-page__header">
          <h1 className="page-title projects-page__title">{t('projects.title')}</h1>
          {can(me, 'lists.clients_and_projects') && (
            <button
              type="button"
              className="button"
              aria-haspopup="dialog"
              onClick={() => setIsCreating(true)}
            >
              {t('projects.new')}
            </button>
          )}
        </div>
        <ProjectsList view={view} onView={onView} />
      </main>
      {isCreating && <NewProjectDialog onClose={() => setIsCreating(false)} />}
    </AppShell>
  );
}
