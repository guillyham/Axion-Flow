// Equipes, from the top bar: a read-only overview of the teams the person can see, one list per
// team (owner's direction B, docs/design/2026-12-04-equipes). Per person: what they are working on
// now, their Capacidade, their open tasks (with how many are late or urgent) and what they
// delivered this past week. Counts only tasks the viewer can see (`GET /api/v1/teams/overview`).
//
// "Abrir em janela" after what a person is working on opens the task window over the overview
// (`?task=<number>`, taskOpening.ts); closing it leaves the page as it was, scroll and open lists
// included. A click on a task's title opens it as a tab (task/taskNavigation.ts).
//
// Teams are managed in Configurações › Equipes (settings/TeamsTab.tsx); "Gerenciar equipes" opens
// it, for those who may open Configurações.
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppShell } from '../components/AppShell.js';
import { People } from '../components/icons.js';
import { usePreferences } from '../preferences.js';
import { boardsQuery, meQuery, teamOverviewQuery } from '../queries.js';
import { useOpenCompanySettings } from '../settings/CompanySettingsDialog.js';
import { canManageCompanySettings } from '../settings/permissions.js';
import { TaskWindow } from '../task/TaskWindow.js';
import { TaskWindowOpenerContext } from '../task/taskOpening.js';
import { boardForNewTask } from '../team-overview/overviewRules.js';
import { TeamSection } from '../team-overview/TeamSection.js';

export function TeamsScreen() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const { task: windowTask } = useSearch({ from: '/authed/equipes' });
  const navigate = useNavigate();
  const overview = useQuery(teamOverviewQuery);
  const boards = useQuery(boardsQuery);
  const { preferences } = usePreferences();
  const openCompanySettings = useOpenCompanySettings();
  // Late is judged against the moment the screen opened, the same for every row.
  const [now] = useState(() => new Date());

  const newTaskBoardId = boardForNewTask(preferences.boardId, boards.data ?? []);
  const teams = overview.data?.teams;

  const openWindow = useCallback(
    (number: number) => {
      void navigate({ to: '/equipes', search: { task: number }, resetScroll: false });
    },
    [navigate],
  );
  const closeWindow = () => {
    void navigate({ to: '/equipes', search: {}, resetScroll: false });
  };

  return (
    <TaskWindowOpenerContext.Provider value={openWindow}>
      <AppShell me={me}>
        <main className="page page--padded">
          <div className="team-overview-page__header">
            <h1 className="page-title">{t('teams.title')}</h1>
            {canManageCompanySettings(me) && (
              <button
                type="button"
                className="button button--outline team-overview-page__manage"
                aria-haspopup="dialog"
                onClick={() => openCompanySettings('teams')}
              >
                <People />
                {t('teams.manageTeams')}
              </button>
            )}
          </div>
          {overview.isPending && <p className="notice">{t('app.loading')}</p>}
          {overview.isError && (
            <p className="error-text" role="alert">
              {t('app.error')}
            </p>
          )}
          {teams && teams.length === 0 && <p className="notice">{t('teams.empty')}</p>}
          {teams?.map((team) => (
            <TeamSection key={team.id} team={team} newTaskBoardId={newTaskBoardId} now={now} />
          ))}
        </main>
        {windowTask !== undefined && (
          <TaskWindow
            key={windowTask}
            number={windowTask}
            viewName={t('teams.title')}
            onClose={closeWindow}
          />
        )}
      </AppShell>
    </TaskWindowOpenerContext.Provider>
  );
}
