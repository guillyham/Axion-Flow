// The brief highlight of a task tab that a click added (or found) while the person stayed on the
// screen ("Abrir a aba e continuar aqui", task/taskNavigation.ts), so they see where it went. One
// tab at a time: a newer arrival replaces the last one. Each arrival has its own id, so a second
// click on the same task plays the highlight again (TabStrip.tsx keys the highlight by it).
import { useSyncExternalStore } from 'react';

/** How long a tab stays highlighted; the CSS animation (app.css, task-tab__arrival) matches it. */
export const TAB_ARRIVAL_MS = 1600;

export type TabArrival = { number: number; id: number };

let current: TabArrival | null = null;
let lastId = 0;
let clearTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function publish(arrival: TabArrival | null): void {
  current = arrival;
  for (const listener of listeners) listener();
}

/** Highlights task `number`'s tab for `TAB_ARRIVAL_MS`. */
export function announceTabArrival(number: number): void {
  if (clearTimer !== undefined) clearTimeout(clearTimer);
  lastId += 1;
  publish({ number, id: lastId });
  clearTimer = setTimeout(() => {
    clearTimer = undefined;
    publish(null);
  }, TAB_ARRIVAL_MS);
}

/** The tab being highlighted now, or null. */
export function tabArrivalNow(): TabArrival | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** `tabArrivalNow`, rendered again whenever it changes. */
export function useTabArrival(): TabArrival | null {
  return useSyncExternalStore(subscribe, tabArrivalNow);
}
