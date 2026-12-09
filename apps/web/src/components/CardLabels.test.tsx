// @vitest-environment happy-dom
// A card's type and tag pills: a plain click (or Enter or Space) collapses or expands them on every
// card of the column; Ctrl/⌘+click or Ctrl/⌘+Enter on the card alone; never opening the task.
import type { TaskResponse, TaskTypeResponse } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { ColumnLabelsProvider } from '../board/useColumnLabels.js';
import { CardLabels } from './CardLabels.js';

const type = { id: 'type-web', name: 'Web', shortName: null, color: '#3366ff' } as TaskTypeResponse;

function taskIn(stageId: string, id: string, number: number): TaskResponse {
  return {
    id,
    number,
    stageId,
    tags: [{ id: `tag-${id}`, name: `Etiqueta ${number}`, color: '#22aa66' }],
  } as TaskResponse;
}

const firstCard = taskIn('stage-1', 'task-1', 1);
const secondCard = taskIn('stage-1', 'task-2', 2);
const otherColumnCard = taskIn('stage-2', 'task-3', 3);

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let opened: ReturnType<typeof vi.fn<() => void>>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  localStorage.clear();
  opened = vi.fn<() => void>();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function showBoard() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <ColumnLabelsProvider>
        {[firstCard, secondCard, otherColumnCard].map((task) => (
          // The card opens its task on a click; the pills must keep that click to themselves.
          <article key={task.id} data-number={task.number} onClick={opened}>
            <CardLabels task={task} type={type} />
          </article>
        ))}
      </ColumnLabelsProvider>,
    ),
  );
}

const pillsOf = (task: TaskResponse) =>
  container!.querySelector<HTMLButtonElement>(`[data-number="${task.number}"] .card-labels`)!;
const isCollapsed = (task: TaskResponse) => pillsOf(task).getAttribute('aria-expanded') === 'false';

function clickPills(task: TaskResponse, modifiers: MouseEventInit = {}) {
  act(() => {
    pillsOf(task).dispatchEvent(new MouseEvent('click', { bubbles: true, ...modifiers }));
  });
}

function pressOnPills(task: TaskResponse, init: KeyboardEventInit) {
  act(() => {
    pillsOf(task).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
  });
}

test('a plain click collapses the pills of every card in the column, and only that column', () => {
  showBoard();

  clickPills(firstCard);

  expect(isCollapsed(firstCard)).toBe(true);
  expect(isCollapsed(secondCard)).toBe(true);
  expect(isCollapsed(otherColumnCard)).toBe(false);
});

test('a second plain click, on any card of the column, expands them all again', () => {
  showBoard();
  clickPills(firstCard);

  clickPills(secondCard);

  expect(isCollapsed(firstCard)).toBe(false);
  expect(isCollapsed(secondCard)).toBe(false);
});

test('Ctrl+click toggles the clicked card alone', () => {
  showBoard();

  clickPills(firstCard, { ctrlKey: true });

  expect(isCollapsed(firstCard)).toBe(true);
  expect(isCollapsed(secondCard)).toBe(false);
});

test('⌘+click toggles the clicked card alone, on a Mac', () => {
  showBoard();
  clickPills(firstCard);

  clickPills(secondCard, { metaKey: true });

  expect(isCollapsed(firstCard)).toBe(true);
  expect(isCollapsed(secondCard)).toBe(false);
});

test('Ctrl+Enter, the keyboard’s way to the one-card toggle, acts on the focused card alone', () => {
  showBoard();

  pressOnPills(firstCard, { key: 'Enter', ctrlKey: true });

  expect(isCollapsed(firstCard)).toBe(true);
  expect(isCollapsed(secondCard)).toBe(false);
});

test('a plain Enter is left to the button: its click acts on the column', () => {
  showBoard();

  pressOnPills(firstCard, { key: 'Enter' });

  // The browser turns Enter on a button into a click; nothing toggles on the key itself.
  expect(isCollapsed(firstCard)).toBe(false);
});

test('a click on the pills never opens the task', () => {
  showBoard();

  clickPills(firstCard);
  clickPills(firstCard, { ctrlKey: true });

  expect(opened).not.toHaveBeenCalled();
});

test('the button says it acts on the column, and how to act on one card', () => {
  showBoard();

  const expanded = pillsOf(firstCard).getAttribute('aria-label');
  expect(expanded).toBe(
    'Recolher etiquetas da coluna: Web, Etiqueta 1. Ctrl/⌘ + clique ou Ctrl/⌘ + Enter: só neste card',
  );
  expect(pillsOf(firstCard).title).toBe(expanded);
  expect(pillsOf(firstCard).getAttribute('aria-keyshortcuts')).toBe('Control+Enter Meta+Enter');

  clickPills(firstCard);

  expect(pillsOf(firstCard).getAttribute('aria-label')).toBe(
    'Expandir etiquetas da coluna: Web, Etiqueta 1. Ctrl/⌘ + clique ou Ctrl/⌘ + Enter: só neste card',
  );
});

test('the column’s choice survives a reload; a one-card exception does not', () => {
  showBoard();
  clickPills(firstCard);
  clickPills(secondCard, { ctrlKey: true });
  act(() => root!.unmount());
  container!.remove();

  showBoard();

  expect(isCollapsed(firstCard)).toBe(true);
  expect(isCollapsed(secondCard)).toBe(true);
  expect(isCollapsed(otherColumnCard)).toBe(false);
});
