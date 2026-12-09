// The board's collapsed labels (columnLabels.ts has the rules), handed to its cards through a
// context: a click on one card's pills changes the look of the other cards of its column, which
// share nothing else. This browser keeps the collapsed columns; one-card exceptions last the visit.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  isCardLabelsCollapsed,
  loadCollapsedLabelStages,
  saveCollapsedLabelStages,
  withCardLabelsToggled,
  withColumnLabelsToggled,
  type LabelCollapse,
} from './columnLabels.js';

type ColumnLabels = {
  isCollapsed: (stageId: string, taskId: string) => boolean;
  /** Every card of the stage's column takes the look this card changes to. */
  toggleColumn: (stageId: string, taskId: string) => void;
  /** This card alone changes. */
  toggleCard: (stageId: string, taskId: string) => void;
};

const ColumnLabelsContext = createContext<ColumnLabels | null>(null);

export function ColumnLabelsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LabelCollapse>(() => ({
    collapsedStages: new Set(loadCollapsedLabelStages()),
    cardExceptions: new Set(),
  }));
  const { collapsedStages } = state;
  useEffect(() => saveCollapsedLabelStages([...collapsedStages]), [collapsedStages]);

  const toggleColumn = useCallback((stageId: string, taskId: string) => {
    setState((current) => withColumnLabelsToggled(current, stageId, taskId));
  }, []);
  const toggleCard = useCallback((stageId: string, taskId: string) => {
    setState((current) => withCardLabelsToggled(current, stageId, taskId));
  }, []);
  const value = useMemo(
    () => ({
      isCollapsed: (stageId: string, taskId: string) =>
        isCardLabelsCollapsed(state, stageId, taskId),
      toggleColumn,
      toggleCard,
    }),
    [state, toggleColumn, toggleCard],
  );
  return <ColumnLabelsContext.Provider value={value}>{children}</ColumnLabelsContext.Provider>;
}

export function useColumnLabels(): ColumnLabels {
  const labels = useContext(ColumnLabelsContext);
  if (labels === null) throw new Error('useColumnLabels needs a ColumnLabelsProvider (the board)');
  return labels;
}
