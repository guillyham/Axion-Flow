// Closing a popup (a menu, the bell's panel) the usual way: a click outside it or Esc anywhere.
import { useEffect, useRef } from 'react';
import { useOpenPopup } from './openPopups.js';

/**
 * While `open`, a click outside the returned element or Esc closes it (`byKey` says it was Esc,
 * so the caller can put focus back on its button). Esc is heard on the document, not on the
 * element, because closing a tab from a list removes the focused button.
 */
export function useDismiss(open: boolean, close: (byKey: boolean) => void) {
  const root = useRef<HTMLDivElement>(null);
  useOpenPopup(open, root);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) close(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close(true);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return root;
}
