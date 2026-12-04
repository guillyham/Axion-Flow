// @vitest-environment happy-dom
// Regression: writing a new task's description in several sittings left one Registro entry per
// sitting after "criou a tarefa" (owner, 2026-12-03). That writing now folds into the creation
// entry (descriptionSessions.ts), which says how many saves it took and opens the text written
// like any description change.
import type { TaskLogEntryResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { DescriptionLogChange } from './DescriptionLogChange.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function creation(data: TaskLogEntryResponse['data']): TaskLogEntryResponse {
  return {
    id: 'c1',
    at: '2026-12-03T13:00:00.000Z',
    actor: { id: 'felipe', name: 'Felipe' },
    type: 'task.created',
    data,
  };
}

function showEntry(entry: TaskLogEntryResponse) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <DescriptionLogChange entry={entry}>Felipe criou a tarefa</DescriptionLogChange>
      </QueryClientProvider>,
    ),
  );
}

const toggle = () => container.querySelector<HTMLButtonElement>('.description-history__toggle');

test('"criou a tarefa" with folded writing says so and opens the text written', () => {
  showEntry(
    creation({
      after: { description: '' },
      descriptionWritten: { before: '', after: '<p>Escopo da tarefa</p>', saves: 6 },
    }),
  );

  expect(container.textContent).toContain(
    'Felipe criou a tarefa · escreveu a descrição em 6 etapas',
  );
  act(() => toggle()!.click());
  expect(container.querySelector('.description-history__detail')?.textContent).toContain(
    'Escopo da tarefa',
  );
});

test('a plain "criou a tarefa" has no toggle and no note', () => {
  showEntry(creation({ after: { description: '<p>Escopo</p>' } }));

  expect(toggle()).toBeNull();
  expect(container.textContent).toBe('Felipe criou a tarefa');
});
