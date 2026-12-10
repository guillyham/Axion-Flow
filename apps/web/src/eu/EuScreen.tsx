// Eu (route /eu; eu.html, eu-time.html): the person's own screen. A header with who they are,
// what is counting; sub-tabs for the tasks assigned to them, created by them,
// followed by them, and their Tempo week. Counts are read in SQL; each list loads its own
// filtered pages, so the header never downloads every task merely to count it.
//
// The sub-tab and each list's filters, order and search live in the address (euView.ts), so
// closing a task opened from here comes back to the screen as it was (task/taskOrigins.ts), and
// are remembered for the next time the person comes to Eu (euViewMemory.ts).
// "Abrir em janela" on a task's row opens the task window over the screen (`?task=<number>`,
// task/taskOpening.ts), as on Equipes; closing it leaves the screen as it was.
import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { Me } from '../api.js';
import { useEffect, useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AppShell } from '../components/AppShell.js';
import { meQuery } from '../queries.js';
import { EuHeader } from './EuHeader.js';
import { EuTabs } from './EuTabs.js';
import { DEFAULT_EU_VIEW, euSearchOf, euViewFrom, type EuView } from './euView.js';
import { rememberEuView } from './euViewMemory.js';
import { useEuTaskCounts } from './useEuTaskCounts.js';
import { TaskListView } from './TaskListView.js';
import { TimeView } from './TimeView.js';
import { isoDate } from './week.js';
import { taskTabLabel } from './taskTabLabel.js';
import { PersonalAutomations } from '../automations/personal/PersonalAutomations.js';
import { TaskWindow } from '../task/TaskWindow.js';
import { TaskWindowOpenerContext } from '../task/taskOpening.js';

export function EuScreen() {
  const { data: me } = useSuspenseQuery(meQuery);
  const search = useSearch({ from: '/authed/eu' });
  const navigate = useNavigate();
  const view = useMemo(() => euViewFrom(search), [search]);
  // The view shown is the one the person comes back to (euViewMemory.ts).
  useEffect(() => {
    rememberEuView(me.id, view);
  }, [me.id, view]);
  // A new view replaces the address (Back leaves Eu); a window is a step of its own.
  const showView = (next: EuView) => {
    void navigate({
      to: '/eu',
      search: euSearchOf(next, search.task),
      replace: true,
      resetScroll: false,
    });
  };
  const showWindow = (task: number | undefined) => {
    void navigate({ to: '/eu', search: euSearchOf(view, task), resetScroll: false });
  };
  return (
    <PersonTaskScreen
      me={me}
      person={me}
      view={view}
      onView={showView}
      windowTask={search.task}
      onShowWindow={showWindow}
    />
  );
}

/** Task queries always run as `me`; `person` is only the list's subject, never the actor. */
export function PersonTaskScreen({
  me,
  person,
  view,
  onView,
  windowTask,
  onShowWindow,
}: {
  me: Me;
  person: Pick<Me, 'id' | 'name' | 'photoUrl'>;
  /** The sub-tab and the list's view, from the address. */
  view: EuView;
  onView: (view: EuView) => void;
  /** The task whose window is open over the screen, from the address. */
  windowTask: number | undefined;
  /** Opens a task's window over the screen, or closes it (undefined). */
  onShowWindow: (task: number | undefined) => void;
}) {
  const { t } = useTranslation();
  const personName = me.id === person.id ? undefined : person.name;
  // Someone else's page has no Tempo or Automações: an address asking for them shows their tasks.
  const tab =
    personName !== undefined && (view.tab === 'time' || view.tab === 'automations')
      ? 'mine'
      : view.tab;
  // Each list starts with its own filters and order.
  const showTab = (next: EuView['tab']) => onView({ ...DEFAULT_EU_VIEW, tab: next });
  const panelId = useId();
  const today = isoDate(new Date());

  // The screen is drawn at once; the counts fill in when they come (grey until then).
  const summary = useEuTaskCounts(person.id, today);
  const counts = summary.data ?? {};

  return (
    <TaskWindowOpenerContext.Provider value={onShowWindow}>
      <AppShell me={me}>
        <main className="page eu">
          <EuHeader person={person} showTimer={personName === undefined} />
          <EuTabs
            tab={tab}
            counts={counts}
            isCounting={summary.isPending}
            panelId={panelId}
            onChange={showTab}
            personName={personName}
          />
          <div
            className="eu__panel"
            id={panelId}
            role="tabpanel"
            aria-label={
              tab === 'time' || tab === 'automations'
                ? t(`eu.tab.${tab}`)
                : taskTabLabel(t, tab, personName)
            }
          >
            {summary.isError && (
              <p className="error-text" role="alert">
                {t('app.error')}
              </p>
            )}
            {tab === 'automations' && personName === undefined && (
              <PersonalAutomations meId={me.id} />
            )}
            {tab === 'time' && <TimeView today={today} />}
            {tab !== 'time' && tab !== 'automations' && (
              // A key per tab: each list starts with its own search text.
              <TaskListView
                key={`${person.id}:${tab}`}
                tab={tab}
                view={view}
                onView={onView}
                personId={person.id}
                personName={personName}
                today={today}
              />
            )}
          </div>
        </main>
        {windowTask !== undefined && (
          <TaskWindow
            key={windowTask}
            number={windowTask}
            viewName={personName ?? t('eu.title')}
            onClose={() => onShowWindow(undefined)}
          />
        )}
      </AppShell>
    </TaskWindowOpenerContext.Provider>
  );
}
