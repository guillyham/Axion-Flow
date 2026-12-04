// @vitest-environment happy-dom
// Regression: Eu read the time of its tasks by asking each of their boards for the time of every
// task on it (one request per board, each counting the whole board). It now asks once for the
// tasks it lists, whatever their boards.
import type { TaskResponse, TasksTimeResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { api } from '../api.js';
import { useTaskTimes, type TaskTime } from './taskTimes.js';

let root: Root | undefined;
let times: ReadonlyMap<number, TaskTime> = new Map();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  vi.restoreAllMocks();
});

function task(number: number, boardId: string): TaskResponse {
  return { number, boardId, estimateMinutes: 60, isOngoing: false } as TaskResponse;
}

function EuList({ tasks }: { tasks: readonly TaskResponse[] }) {
  times = useTaskTimes(tasks);
  return null;
}

it('asks once for the listed tasks’ time, not for each of their boards', async () => {
  const boardRequests = vi.spyOn(api, 'boardTime');
  const answer: TasksTimeResponse = {
    items: [{ taskNumber: 12, workedSeconds: 1200, running: [] }],
  };
  const taskTimeRequests = vi.spyOn(api, 'tasksTime').mockResolvedValue(answer);
  vi.spyOn(api, 'me').mockResolvedValue({ id: 'user-ana' } as never);
  const tasks = [task(34, 'board-b'), task(12, 'board-a'), task(56, 'board-c')];

  root = createRoot(document.createElement('div'));
  await act(async () =>
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <EuList tasks={tasks} />
      </QueryClientProvider>,
    ),
  );

  await act(async () => {
    await vi.waitFor(() => expect(times.size).toBe(3));
  });

  expect(boardRequests).not.toHaveBeenCalled();
  expect(taskTimeRequests).toHaveBeenCalledExactlyOnceWith([12, 34, 56]);
  expect(times.get(12)?.workedSeconds).toBe(1200);
  // A listed task with no time counts zero once the answer is in.
  expect(times.get(34)?.workedSeconds).toBe(0);
});

it('with no tasks listed, asks for nothing', async () => {
  const taskTimeRequests = vi.spyOn(api, 'tasksTime');
  vi.spyOn(api, 'me').mockResolvedValue({ id: 'user-ana' } as never);

  root = createRoot(document.createElement('div'));
  await act(async () =>
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <EuList tasks={[]} />
      </QueryClientProvider>,
    ),
  );

  expect(taskTimeRequests).not.toHaveBeenCalled();
});
