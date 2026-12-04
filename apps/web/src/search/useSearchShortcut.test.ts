// Which key presses put the cursor in "Buscar em tudo".
import { describe, expect, it } from 'vitest';
import { isSearchShortcut } from './useSearchShortcut.js';

const press = (key: string, modifiers: { ctrl?: boolean; meta?: boolean; shift?: boolean } = {}) =>
  isSearchShortcut({
    key,
    ctrlKey: modifiers.ctrl ?? false,
    metaKey: modifiers.meta ?? false,
    shiftKey: modifiers.shift ?? false,
    altKey: false,
    target: null,
  });

describe('isSearchShortcut', () => {
  it('answers Ctrl+K and ⌘K, in either case', () => {
    expect(press('k', { ctrl: true })).toBe(true);
    expect(press('K', { meta: true })).toBe(true);
  });

  it('answers / outside a text field', () => {
    expect(press('/')).toBe(true);
  });

  it('leaves other keys and Ctrl+/ alone', () => {
    expect(press('k')).toBe(false);
    expect(press('/', { ctrl: true })).toBe(false);
    expect(press('k', { ctrl: true, shift: true })).toBe(false);
  });
});
