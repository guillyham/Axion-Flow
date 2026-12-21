// Where the person was in each task open as a tab: the part shown (Descrição, Comentários, Anexos,
// Registro) and how far it was scrolled (owner report 2026-12-21: scroll a task, go to another tab,
// come back, and it was at the top again). Going to another tab takes the task's screen away, so
// TaskParts records its place as it changes and puts it back when the tab shows again. The part's
// text may still be loading then, so the scroll is put back as pageScroll.ts does for screens.
//
// Only a task's tab keeps a place: a window or mini window starts at the top each time it opens.
// Closing the tab forgets it (TabStrip.tsx), so the task opens anew next time. Kept in memory: a
// reload starts the tabs at the top.
import { useEffect, type RefObject } from 'react';
import { restoreScrollPositions } from '../components/pageScroll.js';

export type TaskPart = 'description' | 'comments' | 'attachments' | 'log';

type TaskTabPlace = { part: TaskPart; top: number };

const places = new Map<number, TaskTabPlace>();

/** Forgets task `number`'s place, when its tab closes. */
export function forgetTaskTabPlace(number: number): void {
  places.delete(number);
}

/**
 * Task `number`'s place, for TaskParts. `isTab`: shown in its tab (else nothing is kept); `panel`:
 * the area that scrolls. The part to open first, and the ways to record a new part or scroll.
 */
export function useTaskTabPlace(
  number: number,
  isTab: boolean,
  panel: RefObject<HTMLElement | null>,
) {
  const remembered = isTab ? places.get(number) : undefined;
  const topToRestore = remembered?.top ?? 0;

  // Once, as the tab shows: later scrolls are the person's own.
  useEffect(() => {
    if (topToRestore === 0) return;
    const findPanel = () => {
      const area = panel.current;
      return area === null ? new Map<string, HTMLElement>() : new Map([['panel', area]]);
    };
    restoreScrollPositions(
      window.location.pathname,
      { panel: { top: topToRestore, left: 0 } },
      findPanel,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the place the tab came back with
  }, []);

  return {
    firstPart: remembered?.part ?? ('description' as TaskPart),
    /** Another part was opened: it starts at its top. */
    rememberPart: (part: TaskPart) => {
      if (isTab) places.set(number, { part, top: 0 });
    },
    /** The open part was scrolled. */
    rememberScroll: (part: TaskPart) => {
      if (isTab) places.set(number, { part, top: panel.current?.scrollTop ?? 0 });
    },
  };
}
