// @vitest-environment happy-dom
// Both the ? button and the ? key open the same help, while typing a question mark stays local.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import '../i18n/index.js';
import { ShortcutHelpProvider, ShortcutHelpButton } from './ShortcutHelp.js';

test('the help opens from the button and keyboard, but does not interrupt typed question marks', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() =>
      root.render(
        <ShortcutHelpProvider>
          <ShortcutHelpButton />
          <input aria-label="Typing" />
        </ShortcutHelpProvider>,
      ),
    );
    act(() =>
      container
        .querySelector('input')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })),
    );
    expect(container.querySelector('dialog')).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('button')!.click());
    expect(container.querySelector('dialog')?.textContent).toContain('Atalhos de teclado');
    act(() =>
      container
        .querySelector('dialog')!
        .dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })),
    );
    expect(container.querySelector('dialog')).toBeNull();
    act(() =>
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true }),
      ),
    );
    expect(container.querySelector('dialog')?.textContent).toContain('Ctrl');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

test('the account menu’s ? closes the menu first, then opens the help', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const steps: string[] = [];
  try {
    act(() =>
      root.render(
        <ShortcutHelpProvider>
          <ShortcutHelpButton role="menuitem" beforeOpen={() => steps.push('menu closed')} />
        </ShortcutHelpProvider>,
      ),
    );
    const button = container.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(button.getAttribute('aria-label')).toBe('Abrir atalhos de teclado');
    expect(button.title).toBe('Abrir atalhos de teclado');

    act(() => button.click());

    expect(steps).toEqual(['menu closed']);
    expect(container.querySelector('dialog')?.textContent).toContain('Atalhos de teclado');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

test('closing the help puts focus back where it was, even when what opened it is gone', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() =>
      root.render(
        <ShortcutHelpProvider>
          <button type="button">Avatar</button>
          <ShortcutHelpButton
            role="menuitem"
            beforeOpen={() => container.querySelector<HTMLButtonElement>('button')!.focus()}
          />
        </ShortcutHelpProvider>,
      ),
    );
    const avatar = container.querySelector<HTMLButtonElement>('button')!;

    act(() => container.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
    // A browser moves focus into a modal dialog as it opens; happy-dom does not, so the test does.
    const dialog = container.querySelector('dialog')!;
    act(() => dialog.querySelector<HTMLButtonElement>('button')!.focus());
    act(() => dialog.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })));

    expect(container.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(avatar);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
