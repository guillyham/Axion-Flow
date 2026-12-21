// With "Abrir telas em abas" on, the screen the person arrives at joins the screen tabs, however
// they got there (the top bar, a link, Back, a typed address), and its address is remembered for
// its tab (screen-tabs/screenTabs.ts, screenTabAddresses.ts). Only the arrival at a screen not yet
// a tab changes the stored list: changing filters on a screen writes nothing. An arrival the app
// marked as its own move (`NO_SCREEN_TAB` in its history entry) opens no tab. Leaving a screen
// remembers how far it was scrolled: the router announces a navigation before it draws the next
// screen, so the one left is still there to be measured (as board/boardScroll.ts does). Used once,
// in the shell.
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import type { Me } from '../api.js';
import { scrollPositions } from '../components/pageScroll.js';
import { usePreferences } from '../preferences.js';
import { keys } from '../queries.js';
import { rememberScreenTabAddress, rememberScreenTabScroll } from './screenTabAddresses.js';
import { goneScreenTabs, openScreenTab, screenTabOf } from './screenTabs.js';

export function useScreenTabRecorder(): void {
  const queryClient = useQueryClient();
  const router = useRouter();
  const isAppsOwnMove = useRouterState({
    select: (state) => state.location.state.noScreenTab === true,
  });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  const { preferences, update } = usePreferences();
  const isOn = preferences.openScreensInTabs;

  useEffect(() => {
    const tab = screenTabOf(pathname);
    if (tab === null) return;
    rememberScreenTabAddress(tab.path + searchStr);
  }, [pathname, searchStr]);

  useEffect(() => {
    return router.subscribe('onBeforeNavigate', (navigation) => {
      if (!navigation.pathChanged) return;
      const left = screenTabOf(navigation.fromLocation?.pathname ?? '');
      if (left !== null) rememberScreenTabScroll(left.path, scrollPositions());
    });
  }, [router]);

  useEffect(() => {
    const tab = screenTabOf(pathname);
    if (tab === null || isAppsOwnMove || !isOn) return;
    // Read the cache, not the render: a tab closed a moment ago must not come back.
    const tabs = queryClient.getQueryData<Me>(keys.me)?.preferences.screenTabs ?? [];
    const opened = openScreenTab(tabs, tab.path, tab.path, goneScreenTabs);
    if (opened.join() !== tabs.join()) update({ screenTabs: opened });
    // Not on the filters: a screen already a tab stays as it is when they change.
  }, [pathname, isAppsOwnMove, isOn, queryClient, update]);
}
