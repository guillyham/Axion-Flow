// The task screen's top block (title and tab row) stays at the top while the open part scrolls.
// Side by side, the open part scrolls on its own and needs nothing from here. Stacked (a narrow
// window, a small mini window), the whole column scrolls and the block sticks to its top, so the
// description editor's own sticky toolbar must stop under the block, not behind it: the block's
// height goes to `--task-top-height` on the column around it, which the CSS reads.
import { useLayoutEffect, type RefObject } from 'react';

export function useTopHeight(top: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const block = top.current;
    const column = block?.parentElement;
    if (!block || !column || typeof ResizeObserver === 'undefined') return;
    const measure = () => column.style.setProperty('--task-top-height', `${block.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(block);
    return () => {
      observer.disconnect();
      column.style.removeProperty('--task-top-height');
    };
  }, [top]);
}
