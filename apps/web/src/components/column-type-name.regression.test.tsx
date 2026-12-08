// @vitest-environment happy-dom
// Typing a column's name that matches a type preselects that type, without preventing a person's
// own choice; opening the dialog shows the saved type (board-column-settings.regression.spec.ts).
import type { StageResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import '../i18n/index.js';
import { EditColumnDialog } from './EditColumnDialog.js';

test('Abortada is recognized without case or accents, and a manual type choice is retained', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const stage = {
    id: 'stage',
    boardId: 'board',
    name: 'Coluna',
    timeBehaviour: 'not_counting',
    isAborted: false,
  } as StageResponse;
  const typeName = (input: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const client = new QueryClient();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <EditColumnDialog stage={stage} stages={[stage]} onClose={() => {}} />
        </QueryClientProvider>,
      ),
    );
    const type = container.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
    const name = container.querySelector<HTMLInputElement>('input')!;
    expect(type.textContent).toBe('Não conta tempo');

    typeName(name, 'abórtÁda');
    expect(type.textContent).toBe('Abortada: entregue sem as tarefas seguintes');

    act(() => type.click());
    const paused = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === 'Pausada: trabalho pausado',
    )!;
    act(() => paused.click());
    typeName(name, 'Entregue');
    expect(type.textContent).toBe('Pausada: trabalho pausado');
  } finally {
    act(() => root.unmount());
    client.clear();
    container.remove();
  }
});
