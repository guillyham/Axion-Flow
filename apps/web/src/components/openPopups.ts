// The lists, menus and pickers open right now, as the element each lives in (its button and its
// list). A click outside a modal asks here first: with a list of the modal open, that click closes
// the list only, as the first Esc does (outsideClick.ts).
import { useEffect, type RefObject } from 'react';

const openPopups = new Set<RefObject<HTMLElement | null>>();

/** Counts the popup living in `root` as open for as long as `isOpen`. */
export function useOpenPopup(isOpen: boolean, root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!isOpen) return;
    openPopups.add(root);
    return () => {
      openPopups.delete(root);
    };
  }, [isOpen, root]);
}

export function hasOpenPopup(container: HTMLElement): boolean {
  return [...openPopups].some((root) => container.contains(root.current));
}
