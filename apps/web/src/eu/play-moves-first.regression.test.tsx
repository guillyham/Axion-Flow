// @vitest-environment happy-dom
// Regression (owner, 2026-12-09): in "Tarefas para mim" › Por prioridade, play on task 5 must make
// it number 1 at once. The list waited for the play to be saved and the running timer to be read
// again, two requests that took seconds on a busy server, so the press seemed to do nothing. Now
// the list follows the press while those requests are on their way, and the server's answer
// confirms it. What pause does is the person's choice (owner, 2026-12-10, `priorityOnPlay`):
// "Volta ao lugar" puts the task back in its own place; "Fica em primeiro" (the default) leaves it
// first, because play saved it there (the server does, as a drag does). Requests are mocked.
import {
  normalisePreferences,
  type MyTimerResponse,
  type PriorityOnPlayChoice,
  type TaskResponse,
} from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import { keys } from '../queries.js';
import { useTimerActions } from '../time/useTimer.js';
import { useMyPriorities } from './myPriorities.js';
import { sortTasks } from './myTasks.js';
import { euKeys } from './queries.js';
import { useListRunningTaskNumber } from './timeData.js';

vi.mock('../api.js', () => ({
  api: { myTimer: vi.fn(), startTimer: vi.fn(), pauseTimer: vi.fn(), myTaskPriorities: vi.fn() },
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
  const shown = sortTasks(tasks, 'priority', useMyPriorities(), running);
  return <output>{shown.map((task) => task.number).join(',')}</output>;
}

/** The saved order as the server has it now. */
function savedOnServer(taskNumbers: number[]) {
  vi.mocked(api.myTaskPriorities).mockResolvedValue({ taskNumbers });
}

async function show(
  runningOnServer: number | null,
  priorityOnPlay: PriorityOnPlayChoice = 'returnsToPlace',
  saved: number[] = SAVED_ORDER,
) {
  const preferences = { ...normalisePreferences(undefined), priorityOnPlay };
  client.setQueryData(keys.me, { preferences } as Me);
  vi.mocked(api.myTimer).mockResolvedValue(timerOf(runningOnServer));
  savedOnServer(saved);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <PriorityList />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await vi.waitFor(() => expect(client.getQueryData(keys.myTimer)).toBeDefined());
    await vi.waitFor(() => expect(container.textContent).not.toBe(''));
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

test('Volta ao lugar: pause puts the task back in its own place before the server answers', async () => {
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

test('Volta ao lugar: play and pause never change the person’s order', async () => {
  await show(null);
  vi.mocked(api.startTimer).mockResolvedValue({} as never);
  vi.mocked(api.pauseTimer).mockResolvedValue({} as never);

  await settle(() => timer.start(3));
  await settle(() => timer.pause(3));

  // The mocked api has no saveMyTaskPriorities: a call would throw. The order is still 1–5.
  expect(shownOrder()).toBe('1,2,3,4,5');
});

describe('Fica em primeiro', () => {
  test('play on task 5 makes it number 1 at once, and pause leaves it there', async () => {
    await show(null, 'staysFirst');
    expect(shownOrder()).toBe('1,2,3,4,5');
    const start = slowAnswer<never>();
    vi.mocked(api.startTimer).mockReturnValue(start.promise);

    await settle(() => timer.start(5));

    expect(shownOrder()).toBe('5,1,2,3,4');
    expect(client.getQueryData(euKeys.priorities)).toEqual({ taskNumbers: [5, 1, 2, 3, 4] });

    // The server saved the order with the play; the timer and the order are read again.
    vi.mocked(api.myTimer).mockResolvedValue(timerOf(5));
    savedOnServer([5, 1, 2, 3, 4]);
    await settle(() => start.answer({} as never));
    await settle();
    expect(shownOrder()).toBe('5,1,2,3,4');

    const pause = slowAnswer<never>();
    vi.mocked(api.pauseTimer).mockReturnValue(pause.promise);
    await settle(() => timer.pause(5));
    expect(shownOrder()).toBe('5,1,2,3,4');
    vi.mocked(api.myTimer).mockResolvedValue(timerOf(null));
    await settle(() => pause.answer({} as never));
    await settle();
    expect(shownOrder()).toBe('5,1,2,3,4');
  });

  test('the order is read again after play, so the server’s own order is what stays', async () => {
    await show(null, 'staysFirst');
    vi.mocked(api.startTimer).mockResolvedValue({} as never);
    vi.mocked(api.myTimer).mockResolvedValue(timerOf(4));
    savedOnServer([4, 1, 2, 3, 5]);
    const readsBefore = vi.mocked(api.myTaskPriorities).mock.calls.length;

    await settle(() => timer.start(4));
    await settle();

    expect(vi.mocked(api.myTaskPriorities).mock.calls.length).toBeGreaterThan(readsBefore);
    expect(shownOrder()).toBe('4,1,2,3,5');
  });

  test('a play the server refuses puts the order back', async () => {
    await show(null, 'staysFirst');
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

  test('a task with no place yet goes ahead of the ones placed', async () => {
    await show(null, 'staysFirst', [1, 2]);
    vi.mocked(api.startTimer).mockReturnValue(slowAnswer<never>().promise);

    await settle(() => timer.start(5));

    expect(client.getQueryData(euKeys.priorities)).toEqual({ taskNumbers: [5, 1, 2] });
    expect(shownOrder()).toBe('5,1,2,3,4');
  });
});
