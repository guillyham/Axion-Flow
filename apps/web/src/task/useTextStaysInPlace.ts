// Keeps the description's text where the person sees it when Editar or Concluir switches the mode.
// The editor's toolbar appears above the text while editing and goes away after, which would push
// the text down (or pull it up) under the person's eyes. Editar is in the tab row, so nothing else
// makes room for the toolbar: the scrolling column moves by however far the text moved. At the
// very top of the column nothing scrolls, so the toolbar shows above the text.
import { useLayoutEffect, useRef, type RefObject } from 'react';

/** The nearest ancestor that scrolls vertically; null when only the page does. */
function scrollingAncestor(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') return parent;
  }
  return null;
}

/** Where the text starts inside the column's content: the same whatever the column's scroll. */
function textOffset(text: HTMLElement, column: HTMLElement): number {
  return text.getBoundingClientRect().top - column.getBoundingClientRect().top + column.scrollTop;
}

export function useTextStaysInPlace(
  container: RefObject<HTMLElement | null>,
  isEditing: boolean,
): void {
  const lastOffset = useRef<number | null>(null);

  useLayoutEffect(() => {
    const text = container.current?.querySelector<HTMLElement>('[role="textbox"]');
    const column = text ? scrollingAncestor(text) : null;
    if (!text || !column) return;
    const offset = textOffset(text, column);
    const moved = lastOffset.current === null ? 0 : offset - lastOffset.current;
    lastOffset.current = offset;
    if (moved !== 0 && column.scrollTop > 0) column.scrollTop += moved;
  }, [container, isEditing]);
}
