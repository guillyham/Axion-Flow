// @vitest-environment happy-dom
// Regression: every open task asked GET /tasks/:number/description-edit ("is someone editing the
// description?") every 2 seconds, whichever tab of the task was shown and even while this person
// held the editor. It now asks every 10 seconds, only while Descrição is shown to someone who may
// edit it and is not editing it (never while another tab of the task, or a mini window's other
// tab, is shown); every 3 while someone else edits it, so Editar opens again soon
// after they finish. Starting to edit still asks the API, which refuses a second editor.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import {
  DESCRIPTION_EDITOR_CHECK_MS,
  DESCRIPTION_EDITOR_WAIT_MS,
  useDescriptionEdit,
} from './useDescriptionEdit.js';

const api = vi.hoisted(() => ({
  descriptionEditor: vi.fn(async () => ({ editor: null })),
  acquireDescriptionEdit: vi.fn(async () => ({ editor: null })),
  renewDescriptionEdit: vi.fn(async () => ({ editor: null })),
  releaseDescriptionEdit: vi.fn(async () => undefined),
  task: vi.fn(async () => ({ number: 7 })),
}));
vi.mock('../api.js', () => ({ api, ApiError: class extends Error {} }));
vi.mock('../queries.js', () => ({
  keys: { descriptionEdit: (number: number) => ['task', number, 'description-edit'] },
  taskQuery: (number: number) => ({ queryKey: ['task', number], queryFn: () => api.task() }),
}));

let root: Root | undefined;
let editing: ReturnType<typeof useDescriptionEdit> | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers();
  api.descriptionEditor.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  vi.useRealTimers();
});

function Watcher({ isShown, canEdit }: { isShown: boolean; canEdit: boolean }) {
  editing = useDescriptionEdit(7, () => Promise.resolve(true), canEdit, isShown);
  return null;
}

function open(isShown: boolean, canEdit = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.createElement('div'));
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <Watcher isShown={isShown} canEdit={canEdit} />
      </QueryClientProvider>,
    ),
  );
}

async function wait(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

test('Descrição shown: asks who is editing every 10 seconds, not every 2', async () => {
  open(true);
  await wait(60_000);

  expect(DESCRIPTION_EDITOR_CHECK_MS).toBe(10_000);
  // The first answer, then one every 10 seconds.
  expect(api.descriptionEditor).toHaveBeenCalledTimes(7);
});

test('while someone else edits, asks every 3 seconds, to open Editar soon after they finish', async () => {
  const someoneElse = { userId: 'b', name: 'Bruno', expiresAt: '2026-12-03T15:00:00.000Z' };
  api.descriptionEditor.mockResolvedValue({ editor: someoneElse } as never);
  open(true);
  await wait(30_000);
  api.descriptionEditor.mockResolvedValue({ editor: null });

  expect(DESCRIPTION_EDITOR_WAIT_MS).toBe(3_000);
  expect(api.descriptionEditor).toHaveBeenCalledTimes(11);
  expect(editing!.blockedBy).toEqual(someoneElse);
});

test('another tab of the task shown: never asks', async () => {
  open(false);
  await wait(60_000);

  expect(api.descriptionEditor).not.toHaveBeenCalled();
});

test('someone who may not edit the description never asks who is editing it', async () => {
  open(true, false);
  await wait(60_000);

  expect(api.descriptionEditor).not.toHaveBeenCalled();
});

test('while this person edits the description, nobody else can, so it does not ask', async () => {
  open(true);
  await act(async () => {
    await editing!.start();
  });
  api.descriptionEditor.mockClear();

  await wait(60_000);

  expect(api.descriptionEditor).not.toHaveBeenCalled();
});
