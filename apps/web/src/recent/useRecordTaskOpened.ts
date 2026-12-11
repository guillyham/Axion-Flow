// Tarefas recentes: a screen showing a task tells the server the person opened it, so it goes to
// the top of their list (the clock in the top bar, RecentTasksButton.tsx). Called by the task
// screen, which the task's tab, the task window and the mini windows all show.
//
// What counts is the person seeing the task: a screen in a browser tab opened in the background
// waits until that tab is looked at. Recording never holds up or fails the opening: it is sent
// after the task shows, and its answer, or its failure, is ignored.
import { useEffect } from 'react';
import { api } from '../api.js';

/** Sends the opening, ignoring how it goes. */
export function recordTaskOpened(number: number): void {
  api.recordTaskOpened(number).catch(() => undefined);
}

/** Records task `number` once per task shown, when the page is visible; null records nothing. */
export function useRecordTaskOpened(number: number | null): void {
  useEffect(() => {
    if (number === null) return;
    if (document.visibilityState === 'visible') {
      recordTaskOpened(number);
      return;
    }
    const recordOnceSeen = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', recordOnceSeen);
      recordTaskOpened(number);
    };
    document.addEventListener('visibilitychange', recordOnceSeen);
    return () => document.removeEventListener('visibilitychange', recordOnceSeen);
  }, [number]);
}
