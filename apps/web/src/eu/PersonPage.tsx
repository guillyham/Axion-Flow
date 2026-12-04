// A teammate's task page, reached from Equipes. Identity is visible to the viewer; task queries
// remain authenticated as that viewer and only use the teammate's id as a filter.
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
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
  const person = useQuery(userQuery(personId));
  if (person.error instanceof ApiError && person.error.status === 404) {
    return <NotFoundScreen subject={{ kind: 'person' }} />;
  }
  if (person.data && !person.isError)
    return <PersonTaskScreen key={personId} me={me} person={person.data} />;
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
