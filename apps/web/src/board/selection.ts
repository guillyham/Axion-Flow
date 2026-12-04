// The cards selected on the board for a bulk action (spec §27): a set of task numbers. It is
// cleared when the board changes and on Esc, and forgets tasks that leave the board (moved away,
// deleted, by anyone), so the selection bar never counts cards that are not on screen.
import { useCallback, useEffect, useState } from 'react';

export type Selection = ReadonlySet<number>;

/** The selection with `number` added, or taken out when it was in. */
export function toggled(selection: Selection, number: number): Selection {
  const next = new Set(selection);
  if (next.has(number)) next.delete(number);
  else next.add(number);
  return next;
}

/** The selection with every one of `numbers` in it too ("Selecionar todas as tarefas da coluna"). */
export function withAll(selection: Selection, numbers: Iterable<number>): Selection {
  return new Set([...selection, ...numbers]);
}

/** The selection without the tasks not in `present`; the same object when nothing left. */
export function onlyPresent(selection: Selection, present: Iterable<number>): Selection {
  const onBoard = new Set(present);
  const kept = [...selection].filter((number) => onBoard.has(number));
  return kept.length === selection.size ? selection : new Set(kept);
}

/** Esc clears the selection unless something else used it (a menu, an open dialog). */
function isFreeEscape(event: KeyboardEvent): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented) return false;
  return document.querySelector('dialog[open]') === null;
}

/** The board's selection and what changes it. */
export type BoardSelection = {
  selected: Selection;
  toggle: (number: number) => void;
  selectAll: (numbers: readonly number[]) => void;
  clear: () => void;
};

export function useSelection(boardId: string, numbersOnBoard: readonly number[]): BoardSelection {
  const [state, setState] = useState<{ boardId: string; selected: Selection }>({
    boardId,
    selected: new Set(),
  });
  // Another board: start empty (without an effect, so no frame shows the old selection).
  const selected = state.boardId === boardId ? state.selected : new Set<number>();
  const set = useCallback(
    (change: (selection: Selection) => Selection) =>
      setState((old) => ({
        boardId,
        selected: change(old.boardId === boardId ? old.selected : new Set()),
      })),
    [boardId],
  );
  const clear = useCallback(() => set(() => new Set()), [set]);

  const presentKey = numbersOnBoard.join(',');
  useEffect(() => {
    set((selection) => onlyPresent(selection, numbersOnBoard));
    // Keyed on presentKey, not numbersOnBoard: the array is new on every render, its numbers not.
  }, [presentKey, set]);

  const isSelecting = selected.size > 0;
  useEffect(() => {
    if (!isSelecting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isFreeEscape(event)) clear();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isSelecting, clear]);

  // Stable, so the board's memoised cards keep their props (TaskCard.tsx).
  const toggle = useCallback(
    (number: number) => set((selection) => toggled(selection, number)),
    [set],
  );
  const selectAll = useCallback(
    (numbers: readonly number[]) => set((selection) => withAll(selection, numbers)),
    [set],
  );
  return { selected, toggle, selectAll, clear };
}
