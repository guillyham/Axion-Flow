// @vitest-environment happy-dom
// A board card's ⋯ opened with the keyboard: the focus goes to its first entry, also when that is
// an Apagar that cannot be used yet, so its reason is read out and Esc gives the focus back.
import type { BoardListItemResponse } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { BoardCardMenu } from './BoardCardMenu.js';
import type { BoardMenuEntries } from './boardMenu.js';

let root: Root | undefined;
let container: HTMLDivElement;
const onDelete = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.clearAllMocks();
});

function openMenu(entries: BoardMenuEntries, hasTasks: boolean) {
  const board = { id: 'b1', name: 'Suporte', isLocked: false, hasTasks };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <BoardCardMenu
        board={board as unknown as BoardListItemResponse}
        entries={entries}
        onToggleLock={() => {}}
        onSettings={() => {}}
        onDelete={onDelete}
      />,
    ),
  );
  act(() => menuButton().click());
}

const menuButton = () => container.querySelector<HTMLButtonElement>('.board-card__menu-button')!;
const focused = () => document.activeElement as HTMLElement;
const onlyDelete = { lock: false, settings: false, delete: true };

test('with a disabled Apagar as its only entry, the focus goes to it and its reason', () => {
  openMenu(onlyDelete, true);

  expect(focused().getAttribute('role')).toBe('menuitem');
  expect(focused().textContent).toContain('Apagar');
  expect(focused().textContent).toContain('Mova ou apague as tarefas antes');
  expect(focused().getAttribute('aria-disabled')).toBe('true');
});

test('a disabled Apagar does nothing when chosen, and Esc gives the focus back to the ⋯', () => {
  openMenu(onlyDelete, true);

  act(() => focused().click());
  expect(onDelete).not.toHaveBeenCalled();
  expect(container.querySelector('[role="menu"]')).not.toBeNull();

  act(() => {
    focused().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(container.querySelector('[role="menu"]')).toBeNull();
  expect(focused()).toBe(menuButton());
});

test('an Apagar that can be used is chosen as any entry', () => {
  openMenu(onlyDelete, false);

  expect(focused().hasAttribute('aria-disabled')).toBe(false);
  act(() => focused().click());
  expect(onDelete).toHaveBeenCalledOnce();
});

test('with other entries, the focus goes to the first', () => {
  openMenu({ lock: true, settings: true, delete: true }, true);

  expect(focused().textContent).toBe('Bloquear');
});
