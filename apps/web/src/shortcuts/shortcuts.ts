// The keyboard help's single inventory: application commands, editor commands and widget navigation.
// Coverage tests compare it with the enabled editor keymaps and application key handlers.
export type Shortcut = {
  id: string;
  group: 'app' | 'editor' | 'navigation';
  bindings: readonly string[];
  outsideTyping?: boolean;
};

export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'search', group: 'app', bindings: ['Mod-k'] },
  { id: 'searchSlash', group: 'app', bindings: ['/'], outsideTyping: true },
  { id: 'help', group: 'app', bindings: ['?'], outsideTyping: true },
  { id: 'saveTask', group: 'app', bindings: ['Mod-Enter'] },
  { id: 'sendComment', group: 'app', bindings: ['Mod-Enter'] },
  { id: 'cardLabels', group: 'app', bindings: ['Mod-Enter'] },
  { id: 'choose', group: 'navigation', bindings: ['Enter'] },
  { id: 'close', group: 'navigation', bindings: ['Escape'] },
  {
    id: 'move',
    group: 'navigation',
    bindings: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
  },
  { id: 'focus', group: 'navigation', bindings: ['Tab', 'Shift-Tab'] },
  { id: 'select', group: 'navigation', bindings: ['Space'] },
  { id: 'edges', group: 'navigation', bindings: ['Home', 'End'] },
  { id: 'title', group: 'navigation', bindings: ['Enter', 'Escape'] },
  { id: 'description', group: 'navigation', bindings: ['Escape'] },
  { id: 'taskLink', group: 'editor', bindings: ['#'] },
  { id: 'mention', group: 'editor', bindings: ['@'] },
  { id: 'paragraph', group: 'editor', bindings: ['Mod-Alt-0'] },
  { id: 'heading', group: 'editor', bindings: ['Mod-Alt-1', 'Mod-Alt-2', 'Mod-Alt-3'] },
  { id: 'bold', group: 'editor', bindings: ['Mod-b'] },
  { id: 'italic', group: 'editor', bindings: ['Mod-i'] },
  { id: 'underline', group: 'editor', bindings: ['Mod-u'] },
  { id: 'strike', group: 'editor', bindings: ['Mod-Shift-s'] },
  { id: 'highlight', group: 'editor', bindings: ['Mod-Shift-h'] },
  { id: 'code', group: 'editor', bindings: ['Mod-e'] },
  { id: 'codeBlock', group: 'editor', bindings: ['Mod-Alt-c'] },
  { id: 'quote', group: 'editor', bindings: ['Mod-Shift-b'] },
  { id: 'bulletList', group: 'editor', bindings: ['Mod-Shift-8'] },
  { id: 'orderedList', group: 'editor', bindings: ['Mod-Shift-7'] },
  { id: 'checklist', group: 'editor', bindings: ['Mod-Shift-9'] },
  { id: 'alignLeft', group: 'editor', bindings: ['Mod-Shift-l'] },
  { id: 'alignCenter', group: 'editor', bindings: ['Mod-Shift-e'] },
  { id: 'alignRight', group: 'editor', bindings: ['Mod-Shift-r'] },
  { id: 'alignJustify', group: 'editor', bindings: ['Mod-Shift-j'] },
  { id: 'undo', group: 'editor', bindings: ['Mod-z', 'Mod-я'] },
  { id: 'redo', group: 'editor', bindings: ['Mod-Shift-z', 'Mod-y', 'Mod-Shift-я'] },
  { id: 'selectAll', group: 'editor', bindings: ['Mod-a'] },
  { id: 'backspace', group: 'editor', bindings: ['Backspace', 'Mod-Backspace', 'Shift-Backspace'] },
  { id: 'delete', group: 'editor', bindings: ['Delete', 'Mod-Delete'] },
  {
    id: 'macBackspace',
    group: 'editor',
    bindings: ['Ctrl-h', 'Alt-Backspace', 'Ctrl-Alt-Backspace'],
  },
  { id: 'macDelete', group: 'editor', bindings: ['Ctrl-d', 'Alt-Delete', 'Alt-d'] },
  { id: 'macEdges', group: 'editor', bindings: ['Ctrl-a', 'Ctrl-e'] },
  { id: 'lineBreak', group: 'editor', bindings: ['Shift-Enter', 'Mod-Enter'] },
  { id: 'paragraphBreak', group: 'editor', bindings: ['Enter'] },
  { id: 'indent', group: 'editor', bindings: ['Tab', 'Shift-Tab'] },
  { id: 'dualList', group: 'navigation', bindings: ['Space', 'Enter'] },
];

export function normalizeShortcut(binding: string): string {
  const parts = binding.split('-');
  const key = parts.pop()!;
  const normalizedKey = key === ' ' ? 'space' : key.toLowerCase();
  return [...parts.map((part) => part.toLowerCase()).sort(), normalizedKey].join('-');
}

export function isTypingIn(target: EventTarget | null): boolean {
  if (target === null || !('closest' in target)) return false;
  const element = target as HTMLElement;
  return (
    element.isContentEditable ||
    element.closest('input, textarea, select, [contenteditable="true"]') !== null
  );
}

type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'target'
>;

/**
 * A key that types a character: no Ctrl, Alt or ⌘ (a shortcut), and not Space (which presses a
 * button). On a closed select it starts the list's search (owner rule 2026-12-08, SearchPicker).
 */
export function typesCharacter(event: KeyPress): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  return event.key.length === 1 && event.key !== ' ';
}

export function matchesAppShortcut(event: KeyPress, id: string): boolean {
  const shortcut = SHORTCUTS.find((entry) => entry.id === id && entry.group === 'app');
  if (!shortcut || (shortcut.outsideTyping && isTypingIn(event.target))) return false;
  return shortcut.bindings.some((binding) => {
    const parts = normalizeShortcut(binding).split('-');
    const key = parts.pop()!;
    if (event.key.toLowerCase() !== key) return false;
    if (parts.includes('mod') !== (event.ctrlKey || event.metaKey)) return false;
    if (parts.includes('alt') !== event.altKey) return false;
    // The character itself accounts for Shift on keyboard layouts that need it for ? or /.
    const characterKey = parts.length === 0 && /^[^a-z0-9]$/i.test(key);
    return characterKey || parts.includes('shift') === event.shiftKey;
  });
}
