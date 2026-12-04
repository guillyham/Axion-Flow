// @vitest-environment happy-dom
// Regression: the description editor sends every save of an editing session on the revision it
// opened on (Description.tsx), so each save after the first met a conflict that was only the
// person's own earlier save: a 409, then a retry, two writes for one save (seen by the e2e
// description-autosave spec as a third PATCH). A save now starts from the revision its own earlier
// save made, unless someone else's change came between.
import type { TaskResponse, UpdateTaskBody } from '@rr/shared';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api, ApiError } from '../api.js';
import { keys, taskQuery } from '../queries.js';
import { useTaskActions, type TaskActions } from './useTaskActions.js';

const opened = 'a'.repeat(64);
const afterFirstSave = 'b'.repeat(64);
const afterSecondSave = 'c'.repeat(64);
const someoneElses = 'd'.repeat(64);

const task = {
  number: 42,
  boardId: 'board',
  title: 'Task',
  description: '<p>Opened</p>',
  version: opened,
  assignees: [],
} as unknown as TaskResponse;

type SavedTask = Awaited<ReturnType<typeof api.updateTask>>;

/** The write's answer: the task with its new description and revision. */
function saved(description: string, version: string): SavedTask {
  return { ...task, description, version, flags: [] } as unknown as SavedTask;
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

/** The task screen's save actions, on a cache holding the task as it was opened. */
async function renderActions(): Promise<() => TaskActions> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(keys.task(42), task);
  let actions: TaskActions | undefined;
  function Screen() {
    actions = useTaskActions(useQuery(taskQuery(42)).data!);
    return null;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Screen />
      </QueryClientProvider>,
    ),
  );
  cleanup = () => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  };
  return () => actions!;
}

/** One description save of the editing session, sent on the revision the editor opened on. */
async function saveDescription(actions: () => TaskActions, description: string) {
  await act(async () => {
    await actions().update({ description, editLeaseId: 'lease' }, opened);
  });
}

const sentVersions = (write: { mock: { calls: unknown[][] } }) =>
  write.mock.calls.map((call) => (call[1] as UpdateTaskBody).expectedVersion);

test('the second save of an editing session starts from the revision the first one made', async () => {
  const write = vi
    .spyOn(api, 'updateTask')
    .mockResolvedValueOnce(saved('<p>One</p>', afterFirstSave))
    .mockResolvedValueOnce(saved('<p>Two</p>', afterSecondSave));
  const actions = await renderActions();

  await saveDescription(actions, '<p>One</p>');
  await saveDescription(actions, '<p>Two</p>');

  expect(sentVersions(write)).toEqual([opened, afterFirstSave]);
});

test('after someone else’s change the next save is still checked from where the editor opened', async () => {
  // The first save met another person's change (a 409), merged and went through on their revision:
  // nothing says the opened revision led only to this person's own save.
  const write = vi
    .spyOn(api, 'updateTask')
    .mockRejectedValueOnce(
      new ApiError(409, 'conflict', 'Changed', {
        current: { title: 'Renamed by Ana', description: '<p>Opened</p>', version: someoneElses },
      }),
    )
    .mockResolvedValueOnce(saved('<p>One</p>', afterFirstSave))
    .mockResolvedValueOnce(saved('<p>Two</p>', afterSecondSave));
  const actions = await renderActions();

  await saveDescription(actions, '<p>One</p>');
  await saveDescription(actions, '<p>Two</p>');

  expect(sentVersions(write)).toEqual([opened, someoneElses, opened]);
});
