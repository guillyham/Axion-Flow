// Registro's view, Árvore (the default, the user's choice on 2026-11-29) or Lista, kept per person
// in this browser (like the board's filters,
// useBoardFilters.ts), so it survives a reload and every task opens the way the person left it.
// Storage can be missing or refuse a write (private windows, full quota); the choice then lasts
// for the visit only.
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { readStorage, writeStorage } from '../browserStorage.js';
import { meQuery } from '../queries.js';

export const LOG_VIEWS = ['list', 'tree'] as const;
export type LogView = (typeof LOG_VIEWS)[number];

export const logViewKey = (userId: string) => `rr:task-log-view:${userId}`;

export function parseLogView(stored: string | null): LogView {
  return stored === 'list' ? 'list' : 'tree';
}

/** The signed-in person's Registro view and the way to change it. */
export function useLogView(): [LogView, (view: LogView) => void] {
  const { data: me } = useQuery(meQuery);
  const key = logViewKey(me?.id ?? 'anonymous');
  const [chosen, setChosen] = useState<{ key: string; view: LogView } | null>(null);
  const view = chosen?.key === key ? chosen.view : parseLogView(readStorage(key));

  const setView = useCallback(
    (next: LogView) => {
      setChosen({ key, view: next });
      writeStorage(key, next);
    },
    [key],
  );
  return [view, setView];
}
