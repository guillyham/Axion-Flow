// The task window over a view (owner decision 2026-12-03): only the explicit "Abrir em janela"
// buttons open it, on board cards, the card menu and Equipes rows. A plain click on a task opens
// it as a tab instead (taskNavigation.ts). A view with a task window provides the opener
// (TaskWindowOpenerContext); elsewhere there is no window button.
// A task that is open already is not opened again (openTaskPlaces.ts). The window buttons move a
// task open as a tab into the window, closing the tab, since they ask for the task over this view
// (owner, 2026-12-03); a task in a mini window is brought forward.
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import type { Me } from '../api.js';
import { closeTaskTab, usePreferences } from '../preferences.js';
import { keys } from '../queries.js';
import { useMiniWindowsIfAny } from '../task-windows/MiniWindowsProvider.js';
import { whereTaskIsOpen, type OpenTaskPlace } from './openTaskPlaces.js';

/** Opens a task's window over the current view; null on views that have none. */
export const TaskWindowOpenerContext = createContext<((number: number) => void) | null>(null);

/**
 * Where task `number` is open right now, if anywhere. The tabs are read from the cache, not the
 * render, so a tab opened or closed a moment ago is counted.
 */
function useWhereTaskIsOpen(): (number: number) => OpenTaskPlace | null {
  const queryClient = useQueryClient();
  const { preferences } = usePreferences();
  const miniWindows = useMiniWindowsIfAny();
  return (number) => {
    const taskTabs =
      queryClient.getQueryData<Me>(keys.me)?.preferences.taskTabs ?? preferences.taskTabs;
    const miniWindowNumbers = miniWindows?.miniWindowNumbers ?? [];
    return whereTaskIsOpen(number, { taskTabs, miniWindowNumbers });
  };
}

/**
 * Opens task `number` with `showWindow` (the large window over the view). A task open as a tab
 * moves into the window: its tab closes. A task in a mini window is brought forward instead.
 */
export function useOpenInWindowOnce(): (number: number, showWindow: () => void) => void {
  const whereOpen = useWhereTaskIsOpen();
  const miniWindows = useMiniWindowsIfAny();
  const closeTab = useCloseTaskTab();
  return (number, showWindow) => {
    const place = whereOpen(number);
    if (place === 'miniWindow' && miniWindows) {
      miniWindows.openMiniWindow(number);
      return;
    }
    if (place === 'tab') closeTab(number);
    showWindow();
  };
}

/** Closes task `number`'s tab; the tabs are read from the cache, like `useWhereTaskIsOpen`. */
function useCloseTaskTab(): (number: number) => void {
  const queryClient = useQueryClient();
  const { preferences, update } = usePreferences();
  return (number) => {
    const taskTabs =
      queryClient.getQueryData<Me>(keys.me)?.preferences.taskTabs ?? preferences.taskTabs;
    update({ taskTabs: closeTaskTab(taskTabs, number) });
  };
}

/** The view's way to open a task's window (or the task where it is open), or null where it has none. */
export function useTaskWindowOpener(): ((number: number) => void) | null {
  const openWindow = useContext(TaskWindowOpenerContext);
  const openOnce = useOpenInWindowOnce();
  if (openWindow === null) return null;
  return (number) => openOnce(number, () => openWindow(number));
}
