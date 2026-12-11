// @vitest-environment happy-dom
// Tarefas recentes, the clock in the top bar: the list is asked for only when the panel opens,
// shows the person's last tasks newest first, and "Limpar tudo" empties it. ↑/↓ walk the entries
// and Esc closes the panel with focus back on the clock. The API is mocked.
import type { RecentTaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { RecentTasksButton } from './RecentTasksButton.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to: _to,
    params,
    ...rest
  }: { children: ReactNode; to: string; params: { number: string } } & Record<string, unknown>) => (
    <a href={`/tasks/${params.number}`} {...rest}>
      {children}
    </a>
  ),
}));

function recentTask(number: number, title: string, extra: Partial<RecentTaskResponse> = {}) {
  return {
    number,
    title,
    boardName: 'Sprint 60',
    stageName: 'Fazendo',
    isDelivered: false,
    typeColor: null,
    openedAt: new Date().toISOString(),
    ...extra,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <RecentTasksButton />
      </QueryClientProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const clock = () => container.querySelector<HTMLButtonElement>('button.recent-tasks__button')!;
const entries = () => [...container.querySelectorAll<HTMLAnchorElement>('.recent-task__link')];
const button = (text: string) =>
  [...container.querySelectorAll('button')].find((each) => each.textContent === text);

/** Opens the panel and waits for the list to come in. */
async function openPanel() {
  await act(async () => clock().click());
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('.loading-placeholder')).toBeNull();
  });
}

test('the clock is labelled and asks for nothing until it is opened', () => {
  const asked = vi.spyOn(api, 'recentTasks');

  expect(clock().getAttribute('aria-label')).toBe('Tarefas recentes');
  expect(clock().title).toBe('Tarefas recentes');
  expect(clock().getAttribute('aria-expanded')).toBe('false');
  expect(asked).not.toHaveBeenCalled();
});

test('opening it lists the tasks newest first, each with its number, title, board and stage', async () => {
  vi.spyOn(api, 'recentTasks').mockResolvedValue([
    recentTask(30754, 'Corrigir importação', { typeColor: '#7C3AED' }),
    recentTask(30884, 'Revisar contrato', { isDelivered: true }),
  ]);

  await openPanel();

  expect(container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(
    'Tarefas recentes',
  );
  expect(entries().map((link) => link.getAttribute('href'))).toEqual([
    '/tasks/30754',
    '/tasks/30884',
  ]);
  expect(entries()[0]!.textContent).toContain('#30754');
  expect(entries()[0]!.textContent).toContain('Corrigir importação');
  expect(entries()[0]!.textContent).toContain('Sprint 60 · Fazendo');
  expect(entries()[0]!.getAttribute('style')).toContain('--type-color: #7C3AED');
  expect(entries()[1]!.closest('li')!.className).toContain('recent-task--delivered');
});

test('an empty list says how it fills, and Limpar tudo is off', async () => {
  vi.spyOn(api, 'recentTasks').mockResolvedValue([]);

  await openPanel();

  expect(container.textContent).toContain('As tarefas que você abrir aparecem aqui.');
  expect(button('Limpar tudo')!.disabled).toBe(true);
});

test('Limpar tudo empties the list', async () => {
  vi.spyOn(api, 'recentTasks').mockResolvedValue([recentTask(5, 'Uma tarefa')]);
  const cleared = vi.spyOn(api, 'clearRecentTasks').mockResolvedValue(undefined);
  await openPanel();

  await act(async () => button('Limpar tudo')!.click());

  expect(cleared).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(clock());
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(entries()).toEqual([]);
  });
  expect(container.textContent).toContain('As tarefas que você abrir aparecem aqui.');
});

test('↑ and ↓ walk the entries, wrapping, and Esc closes with focus back on the clock', async () => {
  vi.spyOn(api, 'recentTasks').mockResolvedValue([recentTask(1, 'Um'), recentTask(2, 'Dois')]);
  await openPanel();
  const [first, second] = entries();
  expect(document.activeElement).toBe(first);

  const press = (key: string) =>
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
  press('ArrowDown');
  expect(document.activeElement).toBe(second);
  press('ArrowDown');
  expect(document.activeElement).toBe(first);
  press('ArrowUp');
  expect(document.activeElement).toBe(second);

  press('Escape');
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(clock());
});

test('choosing an entry closes the panel', async () => {
  vi.spyOn(api, 'recentTasks').mockResolvedValue([recentTask(9, 'Nove')]);
  await openPanel();

  await act(async () => entries()[0]!.click());

  expect(container.querySelector('[role="dialog"]')).toBeNull();
});
