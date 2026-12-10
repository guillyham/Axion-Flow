// Eu's rows slide to their new place when the list's order changes without a drag: a play that
// puts its task first, a pause that puts it back (owner, 2026-12-09), an order chosen in Ordenar.
// Each row is drawn at once where it belongs and then eased there from where it was ("FLIP"), with
// the Web Animations API, so nothing is left in the row's own style. Nothing moves for people who
// asked their system for less motion (`prefers-reduced-motion`), nor after a drag, which dnd-kit
// has already animated.
import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Short and eased out: the eye follows the row without waiting for it. */
const MOVE_MS = 220;
const MOVE_EASING = 'cubic-bezier(0.2, 0.7, 0.3, 1)';

function wantsLessMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** Each row's top, by task number, measured from the top of the list (so scrolling does not count). */
function rowTops(list: HTMLElement): Map<number, number> {
  const listTop = list.getBoundingClientRect().top;
  const tops = new Map<number, number>();
  for (const row of list.querySelectorAll<HTMLElement>('[data-task-number]')) {
    tops.set(Number(row.dataset.taskNumber), row.getBoundingClientRect().top - listTop);
  }
  return tops;
}

/**
 * Slides the rows of `listRef` (each marked `data-task-number`) when `order` changes. Set
 * `afterDrag.current` before an order change a drag made: that change is not animated again.
 */
export function useRowMoves(
  listRef: RefObject<HTMLElement | null>,
  order: readonly number[],
  afterDrag: RefObject<boolean>,
): void {
  const lastTops = useRef<Map<number, number> | null>(null);
  const orderKey = order.join(',');

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const tops = rowTops(list);
    const before = lastTops.current;
    lastTops.current = tops;
    const skip = afterDrag.current || wantsLessMotion();
    afterDrag.current = false;
    if (before === null || skip) return;
    for (const row of list.querySelectorAll<HTMLElement>('[data-task-number]')) {
      const number = Number(row.dataset.taskNumber);
      const from = before.get(number);
      const to = tops.get(number);
      // A row that just appeared has nowhere to come from; it is simply there.
      if (from === undefined || to === undefined || Math.abs(from - to) < 1) continue;
      if (typeof row.animate !== 'function') continue;
      row.animate([{ transform: `translateY(${from - to}px)` }, { transform: 'translateY(0)' }], {
        duration: MOVE_MS,
        easing: MOVE_EASING,
      });
    }
    // Only when the order changes: the rows' places do not move otherwise.
  }, [orderKey, listRef, afterDrag]);
}
