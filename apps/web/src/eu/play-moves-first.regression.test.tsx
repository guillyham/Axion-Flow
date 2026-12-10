// @vitest-environment happy-dom
// Regression (owner, 2026-12-09): in "Tarefas para mim" › Por prioridade, play on task 5 must make
// it number 1 at once and pause must put it back in its own place. The list waited for the play to
// be saved and the running timer to be read again, two requests that took seconds on a busy
// server, so the press seemed to do nothing. Now the list follows the press while those requests
// are on their way, and the server's answer confirms it. Requests are mocked.
import type { MyTimerResponse, TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { useTimerActions } from '../time/useTimer.js';
import { sortTasks } from './myTasks.js';
import { useListRunningTaskNumber } from './timeData.js';

vi.mock('../api.js', () => ({
  api: { myTimer: vi.fn(), startTimer: vi.fn(), pauseTimer: vi.fn() },
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let timer: ReturnType<typeof useTimerActions>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.resetAllMocks();
});

/** Five tasks the person placed 1 to 5, due one day after another. */
const tasks = [1, 2, 3, 4, 5].map(
  (number) =>
    ({ number, desiredDueAt: `2030-01-0${number}T15:00:00.000Z` }) as unknown as TaskResponse,
);
const SAVED_ORDER = [1, 2, 3, 4, 5];

function timerOf(taskNumber: number | null): MyTimerResponse {
  if (taskNumber === null) return { running: null };
  return {
    running: {
      entryId: `entry-${taskNumber}`,
      taskNumber,
      taskTitle: `Tarefa ${taskNumber}`,
      startedAt: '2026-12-09T12:00:00.000Z',
    },
  };
}

/** The list's numbers as Eu orders them, with the timer actions Eu's rows use. */
function PriorityList() {
  timer = useTimerActions();
  const running = useListRunningTaskNumber(timer);
  const shown = sortTasks(tasks, 'priority', SAVED_ORDER, running);
  return <output>{shown.map((task) => task.number).join(',')}</output>;
}

async function show(runningOnServer: number | null) {
  vi.mocked(api.myTimer).mockResolvedValue(timerOf(runningOnServer));
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <PriorityList />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await vi.waitFor(() => expect(client.getQueryData(keys.myTimer)).toBeDefined());
  });
  await settle();
}

const shownOrder = () => container.querySelector('output')!.textContent;

/** Does `action` and lets the screen catch up (the query library tells it on the next tick). */
async function settle(action: () => unknown = () => {}) {
  await act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** A request that answers only when the test says so, as a busy server does. */
function slowAnswer<T>() {
  let answer: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer: (value: T) => answer(value) };
}

test('play moves the task to the top before the server answers, and the answer keeps it there', async () => {
  await show(null);
  expect(shownOrder()).toBe('1,2,3,4,5');
  const start = slowAnswer<never>();
  vi.mocked(api.startTimer).mockReturnValue(start.promise);

  await settle(() => timer.start(5));

  expect(shownOrder()).toBe('5,1,2,3,4');
  vi.mocked(api.myTimer).mockResolvedValue(timerOf(5));
  await settle(() => start.answer({} as never));
  await settle();
  expect(shownOrder()).toBe('5,1,2,3,4');
});

test('pause puts the task back in its own place before the server answers', async () => {
  await show(5);
  expect(shownOrder()).toBe('5,1,2,3,4');
  const pause = slowAnswer<never>();
  vi.mocked(api.pauseTimer).mockReturnValue(pause.promise);

  await settle(() => timer.pause(5));

  expect(shownOrder()).toBe('1,2,3,4,5');
  vi.mocked(api.myTimer).mockResolvedValue(timerOf(null));
  await settle(() => pause.answer({} as never));
  await settle();
  expect(shownOrder()).toBe('1,2,3,4,5');
});

test('a play the server refuses goes back to how it was', async () => {
  await show(null);
  const start = slowAnswer<never>();
  vi.mocked(api.startTimer).mockReturnValue(
    start.promise.then(() => Promise.reject(new Error('refused'))),
  );

  await settle(() => timer.start(4));
  expect(shownOrder()).toBe('4,1,2,3,5');

  await settle(() => start.answer({} as never));
  await settle();
  expect(shownOrder()).toBe('1,2,3,4,5');
});

test('play and pause never save the person’s order', async () => {
  await show(null);
  vi.mocked(api.startTimer).mockResolvedValue({} as never);
  vi.mocked(api.pauseTimer).mockResolvedValue({} as never);

  await settle(() => timer.start(3));
  await settle(() => timer.pause(3));

  // The mocked api has no saveMyTaskPriorities: a call would throw. The order is still 1–5.
  expect(shownOrder()).toBe('1,2,3,4,5');
});
