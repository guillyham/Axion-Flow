// @vitest-environment happy-dom
// Regression (owner, 2026-12-09): a big board drew nothing useful until its tasks came. Each
// column said "Nenhuma tarefa" under a count of 0 while its page was still on its way, and the
// columns waited for one another. Now a column is drawn at once, with its name and placeholder
// cards, and fills in when its own page arrives, whatever the other columns are doing.
import type { StageResponse, TaskCardResponse } from '@rr/shared';
import { DndContext } from '@dnd-kit/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { Column } from '../components/Column.js';
import type { ColumnKey } from './columnTasks.js';
import { useColumns, type Columns } from './useColumns.js';

vi.mock('../api.js', async (original) => {
  const actual = await original<typeof import('../api.js')>();
  return { ...actual, api: { ...actual.api, columnPage: vi.fn() } };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stage = {
  id: 'working',
  boardId: 'board',
  name: 'Trabalhando',
  position: 'b',
  timeBehaviour: 'counting',
  isFixed: false,
  isAborted: false,
} as StageResponse;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.mocked(api.columnPage).mockReset();
});

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <DndContext>{node}</DndContext>
      </QueryClientProvider>,
    ),
  );
  cleanups.push(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });
  return {
    container,
    rerender: (next: React.ReactNode) =>
      act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <DndContext>{next}</DndContext>
          </QueryClientProvider>,
        ),
      ),
  };
}

function columnOf(props: { loading: boolean; count: number | null }) {
  return (
    <Column
      stage={stage}
      stages={[stage]}
      tasks={[]}
      count={props.count}
      loading={props.loading}
      projectNames={new Map()}
      types={new Map()}
      movingTasks={new Set()}
      onMove={() => {}}
      selected={new Set()}
      onToggleSelected={() => {}}
      onSelectAll={() => {}}
      onBulkAction={() => {}}
      meId="me"
    />
  );
}

test('a column whose tasks are on their way shows its name and placeholder cards, never “Nenhuma tarefa”', () => {
  const { container } = mount(columnOf({ loading: true, count: null }));

  const column = container.querySelector('section')!;
  expect(column.querySelector('h2')!.textContent).toBe('Trabalhando');
  const status = column.querySelector('[role="status"]')!;
  expect(status.getAttribute('aria-label')).toBe('Carregando as tarefas de Trabalhando');
  expect(column.querySelectorAll('.card--skeleton').length).toBeGreaterThan(0);
  expect(column.textContent).not.toContain('Nenhuma tarefa');
  // The count is not known yet: a placeholder, not a 0.
  expect(column.querySelector('.column__count')!.textContent).not.toContain('0');
  expect(column.querySelector('.column__count .skeleton')).not.toBeNull();
});

test('a loaded empty column says so', () => {
  const { container } = mount(columnOf({ loading: false, count: 0 }));

  expect(container.querySelector('section [role="status"]')).toBeNull();
  expect(container.textContent).toContain('Nenhuma tarefa');
});

const card = (number: number, stageId: string) =>
  ({ id: `task-${number}`, number, stageId, title: `Tarefa ${number}` }) as TaskCardResponse;

test('each column fills in when its own page arrives, while the others still load', async () => {
  const answers = new Map<
    string,
    (page: { items: TaskCardResponse[]; nextCursor: null }) => void
  >();
  vi.mocked(api.columnPage).mockImplementation(
    (column) =>
      new Promise((resolve) => {
        answers.set(column.stageId, resolve);
      }),
  );
  const keys: ColumnKey[] = ['backlog', 'working', 'done'].map((stageId) => ({
    boardId: 'board',
    stageId,
    order: 'position',
    filters: {},
  }));
  let columns!: Columns;
  function Board() {
    columns = useColumns(keys);
    return null;
  }
  mount(<Board />);

  expect(keys.map((key) => columns.isLoading(key.stageId))).toEqual([true, true, true]);

  await act(async () => {
    answers.get('working')!({ items: [card(7, 'working')], nextCursor: null });
    // TanStack Query tells its observers on the next tick.
    await new Promise((settled) => setTimeout(settled, 10));
  });

  expect(keys.map((key) => columns.isLoading(key.stageId))).toEqual([true, false, true]);
  expect(columns.tasks.get('working')!.map((task) => task.number)).toEqual([7]);
  expect(columns.tasks.get('backlog')).toEqual([]);
});
