// @vitest-environment happy-dom
// A count of the Equipes overview (Abertas, Entregues). The overview sends only the count; its
// tasks are asked for when it opens, or before, when the pointer rests on it or it takes the
// keyboard's focus (owner, 2026-12-09: a list brings what it shows, when it shows it). A long list
// comes cut to its first tasks with the full count, and ends saying how many it leaves out.
import type { OverviewList, OverviewTaskListResponse, OverviewTaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { FRESH_FOR_MS } from '../queryClient.js';
import { PREFETCH_AFTER_MS, TaskCountButton } from './TaskCountButton.js';

// The list's links need no router to be checked here.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#task">{children}</a>,
}));

const server = vi.hoisted(() => ({
  asked: [] as { userId: string; list: string }[],
  answer: (_userId: string, _list: string): Promise<OverviewTaskListResponse> =>
    Promise.resolve({ tasks: [], count: 0 }),
}));
vi.mock('../api.js', () => ({
  api: {
    teamOverviewList: (userId: string, list: OverviewList) => {
      server.asked.push({ userId, list });
      return server.answer(userId, list);
    },
  },
}));

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  server.asked = [];
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.useRealTimers();
});

const now = new Date('2026-12-03T12:00:00.000Z');

function tasksNumbered(howMany: number): OverviewTaskResponse[] {
  return Array.from({ length: howMany }, (_, index) => ({
    number: index + 1,
    title: `Tarefa ${index + 1}`,
    isUrgent: false,
    desiredDueAt: null,
  }));
}

function show(count: number, list: OverviewList = 'assigned') {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  // As fresh as the app keeps answers (queryClient.ts), without its retries.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: FRESH_FOR_MS } },
  });
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <TaskCountButton
          userId="bia"
          list={list}
          count={count}
          listName="Tarefas com Bia"
          now={now}
        />
      </QueryClientProvider>,
    ),
  );
}

/** Lets the answers already given reach the screen. */
async function settle() {
  for (let turn = 0; turn < 3; turn++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

const button = () => container.querySelector('button')!;

// React makes its pointer enter and leave out of the events that bubble, as a browser sends them.
function pointerEnters(element: Element) {
  element.dispatchEvent(
    new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body }),
  );
}
function pointerLeaves(element: Element) {
  element.dispatchEvent(
    new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }),
  );
}

test('a cut list shows the full count and says how many tasks it leaves out', async () => {
  server.answer = async () => ({ tasks: tasksNumbered(50), count: 52 });
  show(52);

  expect(button().textContent).toBe('52');
  act(() => button().click());
  await settle();

  expect(server.asked).toEqual([{ userId: 'bia', list: 'assigned' }]);
  expect(container.querySelectorAll('li')).toHaveLength(50);
  expect(container.querySelector('.team-overview__list-more')?.textContent).toBe(
    'e mais 2 tarefas',
  );
});

test('a whole list says nothing more', async () => {
  server.answer = async () => ({ tasks: tasksNumbered(3), count: 3 });
  show(3, 'delivered');

  act(() => button().click());
  await settle();

  expect(server.asked).toEqual([{ userId: 'bia', list: 'delivered' }]);
  expect(container.querySelectorAll('li')).toHaveLength(3);
  expect(container.querySelector('.team-overview__list-more')).toBeNull();
});

test('the counts ask for no list until one is wanted', () => {
  show(7);

  expect(server.asked).toEqual([]);
});

test('a count of 0 is plain text that asks for nothing', () => {
  show(0);

  expect(container.querySelector('button')).toBeNull();
  expect(container.textContent).toBe('0');
  act(() => pointerEnters(container.querySelector('span')!));
  expect(server.asked).toEqual([]);
});

test('while the tasks come the list shows placeholder lines and says it is loading', async () => {
  server.answer = () => new Promise(() => {});
  show(12);

  act(() => button().click());
  await settle();

  const list = container.querySelector('[role="dialog"]')!;
  expect(list.getAttribute('aria-busy')).toBe('true');
  expect(list.querySelectorAll('.team-overview__placeholder')).toHaveLength(3);
  expect(list.querySelector('[role="status"]')?.textContent).toBe('Carregando…');
  expect(list.querySelector('a')).toBeNull();
});

test('a list that could not be read says so', async () => {
  server.answer = () => Promise.reject(new Error('down'));
  show(4);

  act(() => button().click());
  await settle();

  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(container.querySelector('.team-overview__placeholder')).toBeNull();
});

test('the pointer resting on a count asks for its tasks before the click', async () => {
  vi.useFakeTimers();
  server.answer = async () => ({ tasks: tasksNumbered(2), count: 2 });
  show(2);

  act(() => pointerEnters(button()));
  act(() => vi.advanceTimersByTime(PREFETCH_AFTER_MS - 1));
  expect(server.asked).toEqual([]);
  act(() => vi.advanceTimersByTime(1));
  expect(server.asked).toEqual([{ userId: 'bia', list: 'assigned' }]);
  vi.useRealTimers();
  await settle();

  // Opened afterwards, the list is already there, and is not asked for again.
  act(() => button().click());
  expect(container.querySelectorAll('li a')).toHaveLength(2);
  expect(container.querySelector('.team-overview__placeholder')).toBeNull();
  expect(server.asked).toHaveLength(1);
});

test('a pointer passing over a count on its way elsewhere asks for nothing', () => {
  vi.useFakeTimers();
  show(2);

  act(() => pointerEnters(button()));
  act(() => vi.advanceTimersByTime(PREFETCH_AFTER_MS / 2));
  act(() => pointerLeaves(button()));
  act(() => vi.advanceTimersByTime(PREFETCH_AFTER_MS * 2));

  expect(server.asked).toEqual([]);
});

test('a count reached with the keyboard asks for its tasks at once', () => {
  server.answer = () => new Promise(() => {});
  show(5, 'delivered');

  act(() => button().focus());

  expect(server.asked).toEqual([{ userId: 'bia', list: 'delivered' }]);
});
