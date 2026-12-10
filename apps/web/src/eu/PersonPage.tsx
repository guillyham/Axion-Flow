// A teammate's task page, reached from Equipes. Identity is visible to the viewer; task queries
// remain authenticated as that viewer and only use the teammate's id as a filter. The list's view
// and `?task=<number>` (a task's window over the page) live in the address, as on Eu (euView.ts).
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder, PlaceholderText } from '../components/LoadingPlaceholder.js';
import { ApiError } from '../api.js';
import { AppShell } from '../components/AppShell.js';
import { meQuery, userQuery } from '../queries.js';
import { NotFoundScreen } from '../routes/not-found.js';
import { PersonTaskScreen } from './EuScreen.js';
import { euSearchOf, euViewFrom, type EuView } from './euView.js';

export function PersonPage() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const { personId } = useParams({ from: '/authed/pessoas/$personId' });
  const search = useSearch({ from: '/authed/pessoas/$personId' });
  const navigate = useNavigate();
  const person = useQuery(userQuery(personId));
  const view = euViewFrom(search);
  const showView = (next: EuView) => {
    void navigate({
      to: '/pessoas/$personId',
      params: { personId },
      search: euSearchOf(next, search.task),
      replace: true,
      resetScroll: false,
    });
  };
  const showWindow = (task: number | undefined) => {
    void navigate({
      to: '/pessoas/$personId',
      params: { personId },
      search: euSearchOf(view, task),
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
        view={view}
        onView={showView}
        windowTask={search.task}
        onShowWindow={showWindow}
      />
    );
  return (
    <AppShell me={me}>
      <main className="page page--padded">
        {person.isError ? (
          <p className="error-text" role="alert">
            {t('app.error')}
          </p>
        ) : (
          <>
            {/* The person's name and their list, in placeholders while they come. */}
            <h1 className="page-title">
              <PlaceholderText width="wide" />
            </h1>
            <LoadingPlaceholder rows={6} />
          </>
        )}
      </main>
    </AppShell>
  );
}
