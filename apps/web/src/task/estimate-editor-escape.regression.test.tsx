// @vitest-environment happy-dom
// Esc in the estimate editor cancels only the editor: it marks the key as handled, so a mini task
// window around it does not close too (review of the mini task windows branch).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { EstimateEditor } from './EstimateEditor.js';

test('Esc on the estimate editor cancels it and marks the key as handled', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onClose = vi.fn();
  try {
    act(() =>
      root.render(
        <EstimateEditor
          task={{ estimateMinutes: 60, isOngoing: false }}
          onSave={vi.fn()}
          onClose={onClose}
        />,
      ),
    );
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => container.querySelector('button[type="button"]')!.dispatchEvent(escape));

    expect(onClose).toHaveBeenCalledOnce();
    expect(escape.defaultPrevented).toBe(true);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
