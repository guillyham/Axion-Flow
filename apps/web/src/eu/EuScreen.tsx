// Eu (route /eu; eu.html, eu-time.html): the person's own screen. A header with who they are,
// what is counting; sub-tabs for the tasks assigned to them, created by them,
// followed by them, and their Tempo week. Counts are read in SQL; each list loads its own
// filtered pages, so the header never downloads every task merely to count it.
import { useSuspenseQuery } from '@tanstack/react-query';
import type { Me } from '../api.js';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppShell } from '../components/AppShell.js';
import { meQuery } from '../queries.js';
import { EuHeader } from './EuHeader.js';
import { EuTabs, type EuTab } from './EuTabs.js';
import { useEuTaskCounts } from './useEuTaskCounts.js';
import { TaskListView } from './TaskListView.js';
import { TimeView } from './TimeView.js';
import { isoDate } from './week.js';
import { taskTabLabel } from './taskTabLabel.js';
import { PersonalAutomations } from '../automations/personal/PersonalAutomations.js';

export function EuScreen() {
  const { data: me } = useSuspenseQuery(meQuery);
  return <PersonTaskScreen me={me} person={me} />;
}

/** Task queries always run as `me`; `person` is only the list's subject, never the actor. */
export function PersonTaskScreen({
  me,
  person,
}: {
  me: Me;
  person: Pick<Me, 'id' | 'name' | 'photoUrl'>;
}) {
  const { t } = useTranslation();
  const personName = me.id === person.id ? undefined : person.name;
  const [tab, setTab] = useState<EuTab>('mine');
  const panelId = useId();
  const today = isoDate(new Date());

  const summary = useEuTaskCounts(person.id, today);
  const counts = summary.data ?? { mine: 0, created: 0, follow: 0, late: 0 };

  return (
    <AppShell me={me}>
      <main className="page eu">
        <EuHeader person={person} showTimer={personName === undefined} />
        <EuTabs
          tab={tab}
          counts={counts}
          panelId={panelId}
          onChange={setTab}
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
            // A key per tab: each list starts with its own filters and order.
            <TaskListView
              key={`${person.id}:${tab}`}
              tab={tab}
              personId={person.id}
              personName={personName}
              today={today}
            />
          )}
        </div>
      </main>
    </AppShell>
  );
}
