// Every new navigation to a task's page passes here (taskNavigation.ts decides what it does), so
// a click on a task behaves the same wherever it is: a board card or row, Equipes, Eu, the search,
// a notification, a link in a comment or Registro. It sits in the signed-in layout, inside the
// mini windows (router.tsx). Only new navigations (PUSH) count: Back and Forward go where they go.
// The tab strip's own links, and the task window's "Abrir em aba", go to a tab on purpose and skip
// this guard (`ignoreBlocker`).
import { useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import type { Me } from '../api.js';
import { activeTab } from '../components/TabStrip.js';
import { announceTabArrival } from '../components/tabArrival.js';
import { openTaskTab, usePreferences } from '../preferences.js';
import { keys } from '../queries.js';
import { useMiniWindows } from '../task-windows/MiniWindowsProvider.js';
import { taskNumberOfPath } from './openTaskPlaces.js';
import { taskNavigationOutcome } from './taskNavigation.js';

export function TaskNavigationGuard() {
  const queryClient = useQueryClient();
  const { preferences, update } = usePreferences();
  const miniWindows = useMiniWindows();

  // Read the cache, not the render, so a tab opened or closed a moment ago is counted.
  const currentPreferences = () =>
    queryClient.getQueryData<Me>(keys.me)?.preferences ?? preferences;

  const addTab = (number: number) => {
    const shownTask = activeTab(window.location.pathname).task;
    update({ taskTabs: openTaskTab(currentPreferences().taskTabs, number, shownTask) });
  };

  useBlocker({
    shouldBlockFn: ({ next, action }) => {
      if (action !== 'PUSH') return false;
      const number = taskNumberOfPath(next.pathname);
      if (number === null) return false;
      const { openTasksIn, taskTabs } = currentPreferences();
      const open = { taskTabs, miniWindowNumbers: miniWindows.miniWindowNumbers };
      switch (taskNavigationOutcome(number, openTasksIn, open)) {
        case 'goToTask':
          return false;
        case 'bringMiniWindowForward':
          miniWindows.openMiniWindow(number);
          return true;
        case 'addTabAndStay':
          addTab(number);
          announceTabArrival(number);
          return true;
        case 'highlightTab':
          announceTabArrival(number);
          return true;
      }
    },
    enableBeforeUnload: false,
  });

  return null;
}
