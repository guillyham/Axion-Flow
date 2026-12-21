// The screen tabs the strip shows (components/TabStrip.tsx) and how one closes. Shown only while
// "Abrir telas em abas" is on, without the ones the person may not see (screenTabAllowed).
// Closing the tab shown goes to its right neighbour, else its left one, at the address each was
// last at; with none left, to the board tab, else to Quadros, which is then the app's move and
// opens no tab of its own (skipScreenTabFor): the last screen tab closed stays closed.
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { Me } from '../api.js';
import { useMay } from '../permissions/can.js';
import { usePreferences } from '../preferences.js';
import { keys } from '../queries.js';
import { screenTabAddress, skipScreenTabFor } from './screenTabAddresses.js';
import {
  closeScreenTab,
  goneScreenTabs,
  nextScreenTabAfterClose,
  screenTabAllowed,
  screenTabOf,
  type ScreenTab,
} from './screenTabs.js';

export function useStripScreenTabs(pathname: string): {
  tabs: ScreenTab[];
  current: string | null;
  close: (path: string) => void;
} {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const may = useMay();
  const { preferences, update } = usePreferences();
  const { boardId, openScreensInTabs, screenTabs } = preferences;

  const tabs = openScreensInTabs
    ? screenTabs
        .map(screenTabOf)
        .filter((tab): tab is ScreenTab => tab !== null && screenTabAllowed(tab, may))
    : [];
  const current = screenTabOf(pathname)?.path ?? null;

  const goToAnother = (closing: string) => {
    const next = nextScreenTabAfterClose(
      tabs.map((tab) => tab.path),
      closing,
    );
    if (next !== null) {
      void navigate({ href: screenTabAddress(next) });
    } else if (boardId !== null) {
      void navigate({ to: '/boards/$boardId', params: { boardId } });
    } else if (pathname !== '/boards') {
      skipScreenTabFor('/boards');
      void navigate({ to: '/boards' });
    }
  };

  const close = (path: string) => {
    // Read the cache, not the render: two quick closes must not bring the first one back.
    const stored = queryClient.getQueryData<Me>(keys.me)?.preferences.screenTabs ?? screenTabs;
    update({ screenTabs: closeScreenTab(stored, path, goneScreenTabs) });
    if (path === current) goToAnother(path);
  };

  return { tabs, current, close };
}
