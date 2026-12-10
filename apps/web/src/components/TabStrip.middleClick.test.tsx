// @vitest-environment happy-dom
// A middle-button click on a task tab (owner request 2026-12-10, "Botão do meio numa aba" in Meu
// perfil): with "Fecha a aba" it closes the tab exactly as its × does, and the browser neither
// scrolls nor opens a new tab; with "Abre numa nova aba do navegador" the browser does what it did
// before the choice existed. Requests are mocked.
import type { TabMiddleClickChoice } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { TabStrip } from './TabStrip.js';

const router = vi.hoisted(() => ({ pathname: '/boards', navigate: vi.fn() }));

vi.mock('../api.js', () => ({
  api: {
    me: vi.fn(),
    task: vi.fn(),
    taskTypes: vi.fn(),
    myTimer: vi.fn(),
    board: vi.fn(),
    markShareOpened: vi.fn(),
    updatePreferences: vi.fn(),
  },
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ignoreBlocker: _ignore, ...rest }: Record<string, unknown>) => {
    const number = (params as { number?: string } | undefined)?.number ?? '';
    return (
      <a href={(to as string).replace('$number', number)} {...rest}>
        {children as ReactNode}
      </a>
    );
  },
  useNavigate: () => router.navigate,
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: router.pathname } }),
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

const meWith = (taskTabs: number[], tabMiddleClick: TabMiddleClickChoice) =>
  ({
    id: '01JUSER0000000000000MARCIO',
    role: 'member',
    preferences: { theme: 'dark', boardId: null, taskTabs, tabMiddleClick },
    sharedTabs: [],
  }) as unknown as Me;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  router.pathname = '/boards';
  router.navigate = vi.fn();
  vi.mocked(api.task).mockImplementation(
    async (number: number) => ({ number, title: `Tarefa ${number}`, typeId: null }) as never,
  );
  vi.mocked(api.taskTypes).mockResolvedValue({ items: [] } as never);
  vi.mocked(api.myTimer).mockResolvedValue(null as never);
  vi.mocked(api.markShareOpened).mockResolvedValue(undefined);
  vi.mocked(api.updatePreferences).mockImplementation(async (changes) => changes as never);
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

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function show(me: Me) {
  client.setQueryData(keys.me, me);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <TabStrip />
      </QueryClientProvider>,
    );
  });
  await settle();
}

const linkOf = (number: number) =>
  container.querySelector<HTMLAnchorElement>(`a[href="/tasks/${number}"]`);

/** Presses and releases the middle button on the tab's link; returns the two events sent. */
async function middleClick(number: number) {
  const link = linkOf(number)!;
  const press = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true });
  const click = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true });
  await act(async () => {
    link.dispatchEvent(press);
    link.dispatchEvent(click);
  });
  await settle();
  return { press, click };
}

const tabsShown = () =>
  [...container.querySelectorAll<HTMLAnchorElement>('.task-tab__link')].map((link) =>
    link.getAttribute('href'),
  );

test('"Fecha a aba": a middle-button click closes the tab, and the browser does nothing else', async () => {
  await show(meWith([7, 8, 9], 'closeTab'));

  const { press, click } = await middleClick(8);

  expect(tabsShown()).toEqual(['/tasks/7', '/tasks/9']);
  expect(press.defaultPrevented).toBe(true);
  expect(click.defaultPrevented).toBe(true);
});

test('"Fecha a aba" on the task shown goes to the next tab, as the close button does', async () => {
  router.pathname = '/tasks/8';
  await show(meWith([7, 8, 9], 'closeTab'));

  await middleClick(8);

  expect(tabsShown()).toEqual(['/tasks/7', '/tasks/9']);
  expect(router.navigate).toHaveBeenCalledWith({
    to: '/tasks/$number',
    params: { number: '9' },
    ignoreBlocker: true,
  });
});

test('"Abre numa nova aba do navegador": a middle-button click keeps the tab and leaves the browser be', async () => {
  await show(meWith([7, 8, 9], 'openInBrowserTab'));

  const { press, click } = await middleClick(8);

  expect(tabsShown()).toEqual(['/tasks/7', '/tasks/8', '/tasks/9']);
  expect(press.defaultPrevented).toBe(false);
  expect(click.defaultPrevented).toBe(false);
  expect(api.updatePreferences).not.toHaveBeenCalled();
});

test('another button than the middle one never closes a tab', async () => {
  await show(meWith([7, 8], 'closeTab'));

  const click = new MouseEvent('auxclick', { button: 2, bubbles: true, cancelable: true });
  await act(async () => {
    linkOf(8)!.dispatchEvent(click);
  });
  await settle();

  expect(tabsShown()).toEqual(['/tasks/7', '/tasks/8']);
  expect(click.defaultPrevented).toBe(false);
});
