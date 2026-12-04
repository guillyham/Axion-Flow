// @vitest-environment happy-dom
// Reopening asks for one optional reason, with no forced category.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { ReopenPromptProvider, useAskReopen } from './ReopenPrompt.js';

test('Reabrir has one optional text field and sends only its note', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const answered = vi.fn();
  function Open() {
    const ask = useAskReopen();
    return (
      <button
        onClick={() =>
          void ask({
            taskNumber: 42,
            fromStageName: 'Entregue',
            to: { stage: { id: 'doing', name: 'Fazendo' } },
          }).then(answered)
        }
      >
        Open
      </button>
    );
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <ReopenPromptProvider>
          <Open />
        </ReopenPromptProvider>,
      ),
    );
    await act(async () => container.querySelector<HTMLButtonElement>('button')!.click());
    expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    const note = container.querySelector('textarea')!;
    expect(note.required).toBe(false);
    expect(note.parentElement!.textContent).toContain('Motivo (opcional)');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        note,
        'Revisar a entrega',
      );
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () =>
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    expect(answered).toHaveBeenCalledWith({
      stageId: 'doing',
      reason: { note: 'Revisar a entrega' },
    });
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
