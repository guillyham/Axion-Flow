// The keyboard shortcuts that put the cursor in "Buscar em tudo" from anywhere: Ctrl+K (⌘K on a
// Mac), as in most web apps, and `/`, as in GitHub and Gmail. `/` is left alone while the person
// is typing somewhere else, where it is just a character.
import { useEffect, type RefObject } from 'react';
import { matchesAppShortcut } from '../shortcuts/shortcuts.js';

/** Whether a key press asks for the search field. */
export function isSearchShortcut(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'target'>,
): boolean {
  return matchesAppShortcut(event, 'search') || matchesAppShortcut(event, 'searchSlash');
}

/** Focuses (and selects the text of) `input` when the person presses a search shortcut. */
export function useSearchShortcut(input: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isSearchShortcut(event)) return;
      // Ctrl+K would otherwise move the cursor to the browser's own address bar.
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [input]);
}
