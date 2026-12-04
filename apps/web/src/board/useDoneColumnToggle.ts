// Done columns (Entregue, Abortada) start collapsed; opening or closing one is remembered for the
// person, in their preferences (spec §27, doneColumns.ts).
import { useCallback, useRef } from 'react';
import { usePreferences } from '../preferences.js';
import { withDoneStageOpen } from './doneColumns.js';

export function useDoneColumnToggle(): {
  setDoneColumnOpen: (stageId: string, open: boolean) => void;
  /** The same for every render, so the columns do not redraw for it. */
  collapseColumn: (stageId: string) => void;
} {
  const { preferences, update } = usePreferences();
  const setDoneColumnOpen = (stageId: string, open: boolean) =>
    update(
      { openDoneStages: withDoneStageOpen(preferences.openDoneStages, stageId, open) },
      { immediate: true },
    );
  const latestSetDoneColumnOpen = useRef(setDoneColumnOpen);
  latestSetDoneColumnOpen.current = setDoneColumnOpen;
  const collapseColumn = useCallback(
    (stageId: string) => latestSetDoneColumnOpen.current(stageId, false),
    [],
  );
  return { setDoneColumnOpen, collapseColumn };
}
