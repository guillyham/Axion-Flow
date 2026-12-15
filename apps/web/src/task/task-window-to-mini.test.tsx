// @vitest-environment happy-dom
// The large task window's "Mover para mini janela": the task moves into a mini window and the
// large window closes. On a narrow screen, where there are no mini windows, the button is not there.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { TaskWindow } from './TaskWindow.js';

const miniWindows = { openMiniWindow: vi.fn(), isAvailable: true };

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to: _to, params: _params, ...rest }: Record<string, unknown>) => (
    <a {...rest}>{children as ReactNode}</a>
  ),
}));
vi.mock('./LazyTaskScreen.js', () => ({ LazyTaskScreen: () => <p>Tela da tarefa</p> }));
vi.mock('../task-windows/miniWindowsContext.js', () => ({ useMiniWindows: () => miniWindows }));

function moveToMiniButton(): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Mover para mini janela',
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  miniWindows.openMiniWindow.mockClear();
  miniWindows.isAvailable = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

test('Mover para mini janela opens the task in a mini window and closes the large one', () => {
  const onClose = vi.fn();
  act(() => root.render(<TaskWindow number={12} viewName="Sprint 60" onClose={onClose} />));

  act(() => moveToMiniButton()!.click());

  expect(miniWindows.openMiniWindow).toHaveBeenCalledExactlyOnceWith(12);
  expect(onClose).toHaveBeenCalledOnce();
});

test('on a narrow screen the large window has no Mover para mini janela', () => {
  miniWindows.isAvailable = false;

  act(() => root.render(<TaskWindow number={12} viewName="Sprint 60" onClose={vi.fn()} />));

  expect(moveToMiniButton()).toBeUndefined();
});
