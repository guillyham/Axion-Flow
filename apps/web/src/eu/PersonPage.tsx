// A teammate's task page, reached from Equipes. Identity is visible to the viewer; task queries
// remain authenticated as that viewer and only use the teammate's id as a filter. `?task=<number>`
// opens a task's window over the page, as on Eu.
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api.js';
import { AppShell } from '../components/AppShell.js';
import { meQuery, userQuery } from '../queries.js';
import { NotFoundScreen } from '../routes/not-found.js';
import { PersonTaskScreen } from './EuScreen.js';

export function PersonPage() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const { personId } = useParams({ from: '/authed/pessoas/$personId' });
  const search = useSearch({ from: '/authed/pessoas/$personId' });
  const navigate = useNavigate();
  const person = useQuery(userQuery(personId));
  const showWindow = (task: number | undefined) => {
    void navigate({
      to: '/pessoas/$personId',
      params: { personId },
      search: { ...search, task },
      resetScroll: false,
    });
  };
  if (person.error instanceof ApiError && person.error.status === 404) {
    return <NotFoundScreen subject={{ kind: 'person' }} />;
  }
  if (person.data && !person.isError)
    return (
      <PersonTaskScreen
        key={personId}
        me={me}
        person={person.data}
        windowTask={search.task}
        onShowWindow={showWindow}
      />
    );
  return (
    <AppShell me={me}>
      <main className="page page--padded">
        <p
          className={person.isError ? 'error-text' : 'notice'}
          role={person.isError ? 'alert' : 'status'}
        >
          {t(person.isError ? 'app.error' : 'app.loading')}
        </p>
      </main>
    </AppShell>
  );
}
