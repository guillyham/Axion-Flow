// The screen tabs the strip shows (components/TabStrip.tsx) and how one closes. Shown only while
// "Abrir telas em abas" is on, without the ones the person may not see (screenTabAllowed) and
// those whose page is gone (goneScreenTabs). Closing the tab shown goes to its right neighbour,
// else its left one, where each was left; with none left, to the board tab, else to Quadros,
// which is then the app's move and opens no tab of its own (NO_SCREEN_TAB): the last screen tab
// closed stays closed.
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useSyncExternalStore } from 'react';
import type { Me } from '../api.js';
import { useMay } from '../permissions/can.js';
import { usePreferences } from '../preferences.js';
import { keys } from '../queries.js';
import { NO_SCREEN_TAB } from './screenTabAddresses.js';
import { goToScreenTab } from './goToScreenTab.js';
import {
  closeScreenTab,
  goneScreenTabs,
  goneScreenTabsVersion,
  nextScreenTabAfterClose,
  screenTabAllowed,
  screenTabOf,
  subscribeToGoneScreenTabs,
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
  // Drawn again when a tab is found gone, so it stops counting at once.
  useSyncExternalStore(subscribeToGoneScreenTabs, goneScreenTabsVersion);

  const isShown = (tab: ScreenTab | null): tab is ScreenTab =>
    tab !== null && screenTabAllowed(tab, may) && !goneScreenTabs.has(tab.path);
  const tabs = openScreensInTabs ? screenTabs.map(screenTabOf).filter(isShown) : [];
  const current = screenTabOf(pathname)?.path ?? null;

  const goToAnother = (closing: string) => {
    const next = nextScreenTabAfterClose(
      tabs.map((tab) => tab.path),
      closing,
    );
    if (next !== null) {
      goToScreenTab(navigate, next);
    } else if (boardId !== null) {
      void navigate({ to: '/boards/$boardId', params: { boardId } });
    } else if (pathname !== '/boards') {
      void navigate({ to: '/boards', state: NO_SCREEN_TAB });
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
