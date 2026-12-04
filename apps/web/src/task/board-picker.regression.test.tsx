// @vitest-environment happy-dom
// Regression: changing a task's board offered destinations that refuse new tasks.
import type { TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { ChangeBoard } from './SummaryPickers.js';

test('changing boards offers open destinations and excludes board and team locks', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(keys.boards, [
    { id: 'open', name: 'Sprint 149', acceptsNewTasks: true },
    { id: 'board-lock', name: 'Sprint 150', isLocked: true, acceptsNewTasks: false },
    { id: 'team-lock', name: 'Sprint 151', isLocked: false, acceptsNewTasks: false },
  ]);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onPick = vi.fn();
  try {
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ChangeBoard task={{ boardId: 'board-lock' } as TaskResponse} onPick={onPick} />
        </QueryClientProvider>,
      ),
    );
    act(() => container.querySelector<HTMLButtonElement>('button')!.click());
    const options = [...container.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(['Sprint 149']);
    act(() => options[0]!.click());
    expect(onPick).toHaveBeenCalledWith('open');
  } finally {
    act(() => root.unmount());
    client.clear();
    container.remove();
  }
});
