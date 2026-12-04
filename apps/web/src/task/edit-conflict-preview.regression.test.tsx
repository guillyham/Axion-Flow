// @vitest-environment happy-dom
// A conflict identifies the saved author and only shows overlapping fields and changed passages.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { TaskEditConflict } from './TaskEditConflict.js';

test('highlights the edited passage and its author without repeating unchanged content', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const before =
    '<p>Unchanged introduction</p><ul><li>clientId: original-value</li><li>Unchanged item</li></ul><p>Unchanged footer</p>';
  const mine = before.replace('original-value', 'draft-value');
  const saved = before.replace('original-value', 'saved-value');
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(keys.taskLog(42), [
    {
      id: 'event',
      type: 'task.updated',
      at: '2026-12-01T12:30:00.000Z',
      actor: { id: 'bruno', name: 'Bruno' },
      data: { before: { description: before }, after: { description: saved } },
    },
  ]);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <TaskEditConflict
            taskNumber={42}
            conflict={{
              base: { description: before, isUrgent: false },
              current: { description: saved, isUrgent: false, version: 'b'.repeat(64) },
              changes: { description: mine, isUrgent: true },
            }}
            onKeepMine={() => {}}
            onUseSaved={() => {}}
          />
        </QueryClientProvider>,
      ),
    );
    expect(container.textContent).toContain('Bruno');
    expect(container.querySelector('time')?.dateTime).toBe('2026-12-01T12:30:00.000Z');
    expect(container.textContent).not.toContain('Unchanged');
    expect(container.textContent).not.toContain('Urgente');
    expect([...container.querySelectorAll('td mark')].map((node) => node.textContent)).toEqual([
      'draft',
      'saved',
    ]);
    expect([...container.querySelectorAll('td del')].map((node) => node.textContent)).toEqual([
      'original',
      'original',
    ]);
  } finally {
    act(() => root.unmount());
    client.clear();
    container.remove();
  }
});
