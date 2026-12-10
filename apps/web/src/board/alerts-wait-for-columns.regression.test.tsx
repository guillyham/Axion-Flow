// @vitest-environment happy-dom
// Regression (owner, 2026-12-09): the ⚠'s blocked count reads the description of every open task
// of the board, the slowest request the board sent (1.2 s on a 5,000-task sprint,
// docs/reports/2026-12-09-board-load.md), and it went out together with the columns, on the same
// small server. It now waits until the board's columns have come, so it never slows them down.
// Since 2026-12-10 it is the list of blocked tasks (the cards' ⚠ read it too), with the same wait.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { useBoardAlerts } from './useBoardAlerts.js';

vi.mock('../api.js', async (original) => {
  const actual = await original<typeof import('../api.js')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      boardBlockedTasks: vi.fn(async () => ({
        tasks: ['task-1', 'task-2', 'task-3'].map((taskId) => ({ taskId, ruleIds: ['rule'] })),
        rules: [
          {
            id: 'rule',
            stageId: 'done',
            stageName: 'Entregue',
            requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
            taskTypes: null,
          },
        ],
      })),
      boardTaskCounts: vi.fn(async () => ({ stages: [] })),
    },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.mocked(api.boardBlockedTasks).mockClear();
});

const tick = () => act(async () => new Promise((settled) => setTimeout(settled, 10)));

test('the blocked tasks are asked for only once the board’s columns have come', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let answerColumn!: (data: { items: []; nextCursor: null }) => void;
  const columnKey = [...keys.boardColumns('board'), 'working', 'position', {}];
  void client
    .fetchQuery({
      queryKey: columnKey,
      queryFn: () => new Promise((resolve) => (answerColumn = resolve)),
    })
    .catch(() => {});
  let blocked = 0;
  function Alerts() {
    blocked = useBoardAlerts('board').blocked;
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <Alerts />
      </QueryClientProvider>,
    ),
  );
  cleanups.push(() => {
    act(() => root.unmount());
    client.clear();
  });
  await tick();

  expect(api.boardBlockedTasks).not.toHaveBeenCalled();

  answerColumn({ items: [], nextCursor: null });
  await tick();
  await tick();

  expect(api.boardBlockedTasks).toHaveBeenCalledWith('board');
  expect(blocked).toBe(3);
});
