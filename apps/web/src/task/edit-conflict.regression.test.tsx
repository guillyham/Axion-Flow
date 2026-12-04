// @vitest-environment happy-dom
// A stale save keeps the draft until the person explicitly chooses a version.
import type { TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api, ApiError } from '../api.js';
import { keys, taskQuery } from '../queries.js';
import { TaskEditConflict } from './TaskEditConflict.js';
import { useTaskActions } from './useTaskActions.js';

test('the screen keeps typed text and retries only after choosing to keep it', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const original = {
    number: 42,
    boardId: 'board',
    title: 'Original',
    version: 'a'.repeat(64),
    assignees: [],
  } as unknown as TaskResponse;
  const currentVersion = 'b'.repeat(64);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(keys.task(42), original);
  const write = vi
    .spyOn(api, 'updateTask')
    .mockRejectedValueOnce(
      new ApiError(409, 'conflict', 'Changed', {
        current: { title: 'Saved by Ana', version: currentVersion },
      }),
    )
    .mockResolvedValueOnce({ ...original, title: 'My draft', version: 'c'.repeat(64), flags: [] });
  function Screen() {
    const task = useQuery(taskQuery(42)).data!;
    const actions = useTaskActions(task);
    return (
      <>
        <button onClick={() => actions.update({ title: 'My draft' }, original.version)}>
          Save
        </button>
        {actions.conflict && (
          <TaskEditConflict
            conflict={actions.conflict}
            onKeepMine={actions.keepMyChanges}
            onUseSaved={actions.useSavedChanges}
          />
        )}
      </>
    );
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Screen />
        </QueryClientProvider>,
      ),
    );
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button')!.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(client.getQueryData<TaskResponse>(keys.task(42))?.title).toBe('My draft');
    expect(container.textContent).toContain('My draft');
    expect(container.textContent).toContain('Saved by Ana');
    const keep = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Salvar minhas alterações',
    )!;
    await act(async () => {
      keep.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(write).toHaveBeenLastCalledWith(42, {
      title: 'My draft',
      expectedVersion: currentVersion,
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    client.clear();
    container.remove();
    write.mockRestore();
  }
});
