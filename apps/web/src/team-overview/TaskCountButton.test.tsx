// @vitest-environment happy-dom
// A count of the Equipes overview when the API sends only the first tasks of a long list: the
// button shows how many there are in all, and the list ends saying how many it leaves out.
import type { OverviewTaskResponse } from '@rr/shared';
import type { ReactNode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { TaskCountButton } from './TaskCountButton.js';

// The list's links need no router to be checked here.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#task">{children}</a>,
}));

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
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

function show(tasks: OverviewTaskResponse[], count?: number) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <TaskCountButton tasks={tasks} count={count} listName="Tarefas com Bia" now={now} />,
    ),
  );
}

test('a cut list shows the full count and says how many tasks it leaves out', () => {
  show(tasksNumbered(50), 52);

  const button = container.querySelector('button')!;
  expect(button.textContent).toBe('52');
  act(() => button.click());

  expect(container.querySelectorAll('li')).toHaveLength(50);
  expect(container.querySelector('.team-overview__list-more')?.textContent).toBe(
    'e mais 2 tarefas',
  );
});

test('a whole list says nothing more', () => {
  show(tasksNumbered(3));

  const button = container.querySelector('button')!;
  expect(button.textContent).toBe('3');
  act(() => button.click());

  expect(container.querySelectorAll('li')).toHaveLength(3);
  expect(container.querySelector('.team-overview__list-more')).toBeNull();
});
