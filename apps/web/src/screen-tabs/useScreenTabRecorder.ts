// With "Abrir telas em abas" on, the screen the person arrives at joins the screen tabs, however
// they got there (the top bar, a link, Back, a typed address), and its address is remembered for
// its tab (screen-tabs/screenTabs.ts, screenTabAddresses.ts). Only the arrival at a screen not yet
// a tab changes the stored list: changing filters on a screen writes nothing. An arrival the app
// marked as its own move (`skipScreenTabFor`) opens no tab. Used once, in the shell.
import { useQueryClient } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import type { Me } from '../api.js';
import { usePreferences } from '../preferences.js';
import { keys } from '../queries.js';
import { rememberScreenTabAddress, takeScreenTabSkip } from './screenTabAddresses.js';
import { goneScreenTabs, openScreenTab, screenTabOf } from './screenTabs.js';

export function useScreenTabRecorder(): void {
  const queryClient = useQueryClient();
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
    const tab = screenTabOf(pathname);
    if (tab === null) return;
    // Used up even when the switch is off, so a mark never outlives the move it was made for.
    if (takeScreenTabSkip(tab.path) || !isOn) return;
    // Read the cache, not the render: a tab closed a moment ago must not come back.
    const tabs = queryClient.getQueryData<Me>(keys.me)?.preferences.screenTabs ?? [];
    const opened = openScreenTab(tabs, tab.path, tab.path, goneScreenTabs);
    if (opened.join() !== tabs.join()) update({ screenTabs: opened });
    // Not on the filters: a screen already a tab stays as it is when they change.
  }, [pathname, isOn, queryClient, update]);
}
