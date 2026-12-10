// @vitest-environment happy-dom
// The task summary's Tags row (owner request 2026-12-09): each tag chip has a small × that takes
// the tag off the task in one click, through the same whole-list save as the picker
// (PUT /tasks/:number/tags), so its event and history stay the same. Only people who may edit the
// task get it; after a removal the focus goes on to the next ×, or to the + when none is left.
import type { TaskResponse, TaskTagResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { TaskTags } from './TaskTags.js';

vi.mock('../api.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api.js')>();
  return { ...original, api: { setTaskTags: vi.fn() } };
});

const IMPORTED: TaskTagResponse = {
  id: 'tag-imported',
  name: 'Importada',
  color: '#2F80ED',
  isArchived: false,
};
const REVIEW: TaskTagResponse = {
  id: 'tag-review',
  name: 'Revisão',
  color: null,
  isArchived: false,
};

let root: Root | undefined;
let container: HTMLDivElement;
let queryClient: QueryClient;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  vi.mocked(api.setTaskTags).mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  // What this row does not need (the people, the company's tags) stays loading, never asked for.
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, queryFn: () => new Promise<never>(() => {}) } },
  });
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function taskWith(tags: TaskTagResponse[], canEdit = true): TaskResponse {
  return { number: 7, boardId: 'board-1', tags, canEdit } as TaskResponse;
}

/** TaskTags over the cached task, as the task screen draws it: a removal shows at once. */
function CachedTaskTags({ number }: { number: number }) {
  const task = useQuery<TaskResponse>({ queryKey: keys.task(number), enabled: false });
  return task.data ? <TaskTags task={task.data} /> : null;
}

function show(task: TaskResponse) {
  queryClient.setQueryData(keys.task(task.number), task);
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <CachedTaskTags number={task.number} />
      </QueryClientProvider>,
    ),
  );
}

const removeButton = (name: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="Remover a etiqueta ${name}"]`);
const chipNames = () =>
  [...container.querySelectorAll('.task-tags__list .tag-chip')].map((chip) =>
    chip.textContent?.trim(),
  );

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test('each tag has a × named for it; a click saves the other tags and the chip goes', async () => {
  vi.mocked(api.setTaskTags).mockResolvedValue(taskWith([REVIEW]));
  show(taskWith([IMPORTED, REVIEW]));

  const remove = removeButton('Importada')!;
  expect(remove.type).toBe('button');
  expect(remove.querySelector('svg')).not.toBeNull();
  expect(removeButton('Revisão')).not.toBeNull();
  act(() => remove.click());
  await settle();

  expect(api.setTaskTags).toHaveBeenCalledExactlyOnceWith(7, { tagIds: ['tag-review'] });
  expect(chipNames()).toEqual(['Revisão']);
  // The + for adding stays.
  expect(container.querySelector('button[aria-label="Adicionar tag"]')).not.toBeNull();
});

test('after a removal the focus goes to the next ×, and to the + after the last one', async () => {
  vi.mocked(api.setTaskTags)
    .mockResolvedValueOnce(taskWith([REVIEW]))
    .mockResolvedValueOnce(taskWith([]));
  show(taskWith([IMPORTED, REVIEW]));

  act(() => removeButton('Importada')!.click());
  await settle();
  expect(document.activeElement).toBe(removeButton('Revisão'));

  act(() => removeButton('Revisão')!.click());
  await settle();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Adicionar tag');
});

test('someone who may not edit the task sees the tags without any ×', () => {
  show(taskWith([IMPORTED, REVIEW], false));

  expect(chipNames()).toEqual(['Importada', 'Revisão']);
  expect(container.querySelector('[aria-label^="Remover a etiqueta"]')).toBeNull();
});
