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
