// One project's page (Empresa › Projetos › a project): "Todos os clientes › <cliente> › <projeto>",
// its name, and four tabs: Descrição, Estatísticas, Tarefas and Anexos.
// People with the "clientes e projetos" switch get a fifth, Configurações, first: the project's
// fields and Fechar projeto. The open tab is in the address (`?tab=tasks`), so a reload or a link
// opens the same one. A project the person cannot see answers 404, drawn as the shared not-found
// screen (routes/not-found.tsx).
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useId, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder, PlaceholderText } from '../components/LoadingPlaceholder.js';
import { ApiError } from '../api.js';
import { AppShell } from '../components/AppShell.js';
import { can } from '../permissions/can.js';
import { meQuery, projectQuery } from '../queries.js';
import { NotFoundScreen } from '../routes/not-found.js';
import { ProjectDescription } from './ProjectDescription.js';
import { ProjectFiles } from './ProjectFiles.js';
import { ProjectSettings } from './ProjectSettings.js';
import { ProjectStatistics } from './ProjectStatistics.js';
import { ProjectTasks } from './ProjectTasks.js';

export const PROJECT_TABS = ['settings', 'description', 'statistics', 'tasks', 'files'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

/**
 * The tabs this person gets. Configurações only with the switch that lets them change projects;
 * the server checks the same switch on every change it makes.
 */
export function projectTabsFor(mayManage: boolean): readonly ProjectTab[] {
  return mayManage ? PROJECT_TABS : PROJECT_TABS.filter((part) => part !== 'settings');
}

/** The tab an address asks for; Estatísticas when it names none (or one that does not exist). */
export function projectPageSearch(search: Record<string, unknown>): { tab?: ProjectTab } {
  const tab = PROJECT_TABS.find((candidate) => candidate === search.tab);
  return tab === undefined || tab === 'statistics' ? {} : { tab };
}

const ARROW_STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };

export function ProjectPage() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const { projectId } = useParams({ from: '/authed/projetos/$projectId' });
  const { tab: askedTab = 'statistics' } = useSearch({ from: '/authed/projetos/$projectId' });
  const tabs = projectTabsFor(can(me, 'lists.clients_and_projects'));
  // A link to Configurações, opened by someone without the switch, lands on Estatísticas.
  const tab = tabs.includes(askedTab) ? askedTab : 'statistics';
  const navigate = useNavigate();
  const project = useQuery(projectQuery(projectId));
  const idPrefix = useId();
  const tabId = (part: ProjectTab) => `${idPrefix}-tab-${part}`;
  const panelId = (part: ProjectTab) => `${idPrefix}-panel-${part}`;

  const open = (part: ProjectTab) =>
    void navigate({
      to: '/projetos/$projectId',
      params: { projectId },
      search: projectPageSearch({ tab: part }),
      replace: true,
    });
  // Arrow keys move between the tabs (WAI-ARIA tabs pattern), as on the task screen.
  const onKeyDown = (event: KeyboardEvent) => {
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    const index = tabs.indexOf(tab);
    const next = tabs[(index + step + tabs.length) % tabs.length]!;
    open(next);
    document.getElementById(tabId(next))?.focus();
  };

  if (project.error instanceof ApiError && project.error.status === 404) {
    return <NotFoundScreen subject={{ kind: 'project' }} />;
  }
  if (project.isError) {
    return (
      <AppShell me={me}>
        <main className="page page--padded">
          <p className="error-text" role="alert">
            {t('app.error')}
          </p>
        </main>
      </AppShell>
    );
  }
  const detail = project.data;

  return (
    <AppShell me={me}>
      <main className="page project-page">
        <header className="project-page__header">
          <nav className="breadcrumb" aria-label={t('projects.page.breadcrumb')}>
            <ol>
              <li>
                <Link to="/clientes" className="breadcrumb__link">
                  {t('projects.page.allClients')}
                </Link>
              </li>
              <li>
                {detail ? (
                  <Link
                    to="/clientes/$clientId"
                    params={{ clientId: detail.clientId }}
                    className="breadcrumb__link"
                  >
                    {detail.clientName}
                  </Link>
                ) : (
                  '…'
                )}
              </li>
              <li aria-current="page">{detail?.name ?? '…'}</li>
            </ol>
          </nav>
          <h1 className="page-title project-page__title">
            {detail?.name ?? <PlaceholderText width="wide" />}
            {detail?.isClosed && (
              <span className="project-page__closed">{t('projects.page.closed')}</span>
            )}
          </h1>
          <div
            className="project-tabs"
            role="tablist"
            aria-label={t('projects.page.tabs')}
            onKeyDown={onKeyDown}
          >
            {tabs.map((part) => (
              <button
                key={part}
                type="button"
                role="tab"
                id={tabId(part)}
                className="project-tabs__tab"
                aria-selected={part === tab}
                aria-controls={panelId(part)}
                tabIndex={part === tab ? 0 : -1}
                onClick={() => open(part)}
              >
                {t(`projects.page.tab.${part}`)}
              </button>
            ))}
          </div>
        </header>
        <div
          className="project-page__panel"
          role="tabpanel"
          id={panelId(tab)}
          aria-labelledby={tabId(tab)}
        >
          {/* The parts drawn from the project itself, in placeholders while it comes. */}
          {!detail && tab !== 'tasks' && tab !== 'files' && <LoadingPlaceholder rows={5} />}
          {detail && tab === 'settings' && <ProjectSettings key={detail.id} project={detail} />}
          {detail && tab === 'description' && <ProjectDescription project={detail} me={me} />}
          {detail && tab === 'statistics' && <ProjectStatistics project={detail} />}
          {tab === 'tasks' && <ProjectTasks projectId={projectId} />}
          {tab === 'files' && <ProjectFiles projectId={projectId} />}
        </div>
      </main>
    </AppShell>
  );
}
