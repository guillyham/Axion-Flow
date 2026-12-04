// A whole screen saying that a link cannot be shown, inside the shell so the top bar (and its
// search) is there. Drawn for an address the app does not know (/teams, a typo, an old link: the
// signed-in layout's `notFoundComponent`, router.tsx) and by every page whose API answer is 404:
// a task, a board or sprint, a project, a client, a person. The panel itself is errors/NotFound.tsx.
import { useSuspenseQuery } from '@tanstack/react-query';
import { AppShell } from '../components/AppShell.js';
import { NotFound, type NotFoundSubject } from '../errors/NotFound.js';
import { usePreferences } from '../preferences.js';
import { meQuery } from '../queries.js';

export function NotFoundScreen({ subject }: { subject: NotFoundSubject }) {
  const { data: me } = useSuspenseQuery(meQuery);
  const { preferences } = usePreferences();
  return (
    <AppShell me={me}>
      <main className="page not-found-page">
        <NotFound
          subject={subject}
          isAdmin={me.role === 'admin'}
          lastBoardId={preferences.boardId}
        />
      </main>
    </AppShell>
  );
}

/** An address the app does not know. */
export function UnknownAddressScreen() {
  return <NotFoundScreen subject={{ kind: 'page' }} />;
}
