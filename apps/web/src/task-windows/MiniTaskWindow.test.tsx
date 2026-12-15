// @vitest-environment happy-dom
// A mini task window's keyboard and buttons: Esc closes it unless something inside it owns the
// Esc, the bar takes focus when the window opens, the arrow keys on the bar move it, and a wide
// window's side panel button collapses the details column.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { MiniTaskWindow, type MiniTaskWindowProps } from './MiniTaskWindow.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to: _to, params: _params, ...rest }: Record<string, unknown>) => (
    <a {...rest}>{children as ReactNode}</a>
  ),
}));

// The task screen itself is tested on its own; here it is a stand-in with a field and a dialog.
const taskScreenRenders = vi.fn();

vi.mock('../task/LazyTaskScreen.js', () => ({
  LazyTaskScreen: ({ onDeleted }: { onDeleted: () => void }) => (
    <div ref={() => taskScreenRenders()}>
      <button type="button" onClick={onDeleted}>
        Apagar
      </button>
      <input aria-label="Campo" />
      <dialog open aria-label="Ajustar tempo" hidden>
        <button type="button">Dentro do diálogo</button>
      </dialog>
    </div>
  ),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function renderWindow(change: Partial<MiniTaskWindowProps> = {}, withDialog = false) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(['task', 12], { number: 12, title: 'Revisar contrato' });
  const props: MiniTaskWindowProps = {
    window: { number: 12, x: 100, y: 100, width: 480, height: 560 },
    stackOrder: 1,
    viewport: { width: 1280, height: 800 },
    takesFocus: false,
    onFocusTaken: vi.fn(),
    onRaise: vi.fn(),
    onPlace: vi.fn(),
    onClose: vi.fn(),
    onMoveToTabs: vi.fn(),
    isSidePanelCollapsed: false,
    onToggleSidePanel: vi.fn(),
    ...change,
  };
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MiniTaskWindow {...props} />
      </QueryClientProvider>,
    ),
  );
  const dialog = container.querySelector('dialog')!;
  if (!withDialog) dialog.remove();
  return props;
}

function pressEscape(target: Element) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
}

test('Esc on the window closes it', () => {
  const props = renderWindow();

  pressEscape(container.querySelector('.mini-window__bar')!);

  expect(props.onClose).toHaveBeenCalledOnce();
});

test('Esc while a dialog is open inside the window leaves the window open', () => {
  const props = renderWindow({}, true);

  pressEscape(container.querySelector('dialog button')!);

  expect(props.onClose).not.toHaveBeenCalled();
});

test('Esc in a field being edited leaves the window open', () => {
  const props = renderWindow();

  pressEscape(container.querySelector('input')!);

  expect(props.onClose).not.toHaveBeenCalled();
});

test('the window is a dialog labelled with its task, and its bar takes focus when it opens', () => {
  const props = renderWindow({ takesFocus: true });

  const section = container.querySelector('[role="dialog"]')!;
  expect(section.getAttribute('aria-label')).toBe('Tarefa #12');
  expect(document.activeElement).toBe(container.querySelector('.mini-window__bar'));
  expect(props.onFocusTaken).toHaveBeenCalledOnce();
});

test('ArrowRight on the bar moves the window 16px; Shift+ArrowDown makes it taller', () => {
  const props = renderWindow();
  const bar = container.querySelector('.mini-window__bar')!;

  act(() => {
    bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    bar.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }),
    );
  });

  expect(props.onPlace).toHaveBeenNthCalledWith(1, { x: 116, y: 100, width: 480, height: 560 });
  expect(props.onPlace).toHaveBeenNthCalledWith(2, { x: 100, y: 100, width: 480, height: 576 });
});

test('the bar has only Mover para as abas and Fechar', () => {
  const props = renderWindow();
  const bar = container.querySelector('.mini-window__bar')!;

  const names = [...bar.querySelectorAll('button, a')].map((control) =>
    control.getAttribute('aria-label'),
  );
  act(() => bar.querySelector<HTMLButtonElement>('[aria-label="Mover para as abas"]')!.click());
  act(() => bar.querySelector<HTMLButtonElement>('[aria-label="Fechar a janela"]')!.click());

  expect(names).toEqual(['Mover para as abas', 'Fechar a janela']);
  expect(props.onMoveToTabs).toHaveBeenCalledOnce();
  expect(props.onClose).toHaveBeenCalledOnce();
});

test('deleting the task inside the window closes only the window', () => {
  const props = renderWindow();

  const deleteButton = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Apagar',
  );
  act(() => deleteButton!.click());

  expect(props.onClose).toHaveBeenCalledOnce();
  expect(props.onMoveToTabs).not.toHaveBeenCalled();
});

test('dragging the window does not draw the task screen again on every pointer move', () => {
  renderWindow();
  const bar = container.querySelector<HTMLElement>('.mini-window__bar')!;
  bar.setPointerCapture = () => undefined;
  taskScreenRenders.mockClear();

  act(() => {
    bar.dispatchEvent(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerId: 1,
        clientX: 200,
        clientY: 110,
        bubbles: true,
      }),
    );
    for (let step = 1; step <= 5; step += 1) {
      bar.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 1,
          clientX: 200 + step * 10,
          clientY: 110,
          bubbles: true,
        }),
      );
    }
  });

  expect(container.querySelector<HTMLElement>('.mini-window')!.style.left).toBe('150px');
  expect(taskScreenRenders).not.toHaveBeenCalled();
});

const WIDE = { number: 12, x: 100, y: 100, width: 960, height: 560 };

const sidePanelButton = () =>
  container.querySelector<HTMLButtonElement>('.mini-window__side-panel-toggle');

test('a narrow window shows the details under the description, with no side panel button', () => {
  renderWindow();

  expect(sidePanelButton()).toBeNull();
});

test('a wide window offers to collapse its side panel', () => {
  const props = renderWindow({ window: WIDE });

  const button = sidePanelButton()!;
  expect(button.getAttribute('aria-label')).toBe('Recolher o painel lateral');
  expect(button.getAttribute('aria-expanded')).toBe('true');
  act(() => button.click());
  expect(props.onToggleSidePanel).toHaveBeenCalledOnce();
});

test('with the side panel collapsed, the window hides it and offers to show it again', () => {
  renderWindow({ window: WIDE, isSidePanelCollapsed: true });

  expect(container.querySelector('.mini-window--side-panel-collapsed')).not.toBeNull();
  expect(sidePanelButton()!.getAttribute('aria-label')).toBe('Mostrar o painel lateral');
  expect(sidePanelButton()!.getAttribute('aria-expanded')).toBe('false');
});
