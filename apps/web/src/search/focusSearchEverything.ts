// Puts the cursor in the top bar's "Buscar em tudo" from a button elsewhere on the screen (the
// not-found panel's "Buscar tarefas"), as Ctrl+K does from the keyboard (useSearchShortcut.ts).
// The field lives in the top bar, which every signed-in screen draws once.

/** The class of the field's input (SearchEverything.tsx). */
export const SEARCH_EVERYTHING_INPUT_CLASS = 'search-everything__input';

export function focusSearchEverything(): void {
  const input = document.querySelector<HTMLInputElement>(`.${SEARCH_EVERYTHING_INPUT_CLASS}`);
  input?.focus();
  input?.select();
}
