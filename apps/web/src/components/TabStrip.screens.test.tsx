// @vitest-environment happy-dom
// Screen tabs on the strip ("Abrir telas em abas", owner idea 2026-12-21): with the switch on,
// each screen the person opened has a tab between the board tab and the task tabs, named after the
// screen or the thing it shows; it closes as a task tab does. Requests are mocked.
import type { UserPreferences } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError, type Me } from '../api.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import {
  rememberScreenTabAddress,
  rememberScreenTabScroll,
} from '../screen-tabs/screenTabAddresses.js';
import { restoreScrollPositions } from './pageScroll.js';
import { TabStrip } from './TabStrip.js';

const router = vi.hoisted(() => ({ pathname: '/equipes', navigate: vi.fn() }));

vi.mock('./pageScroll.js', async () => ({
  ...(await vi.importActual<object>('./pageScroll.js')),
  restoreScrollPositions: vi.fn(),
}));

vi.mock('../api.js', async () => {
  const actual = await vi.importActual<typeof import('../api.js')>('../api.js');
  return {
    ApiError: actual.ApiError,
    api: {
      me: vi.fn(),
      task: vi.fn(),
      taskTypes: vi.fn(),
      myTimer: vi.fn(),
      board: vi.fn(),
      markShareOpened: vi.fn(),
      updatePreferences: vi.fn(),
      user: vi.fn(),
      project: vi.fn(),
      client: vi.fn(),
      customReport: vi.fn(),
    },
  };
});

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ignoreBlocker: _ignore, ...rest }: Record<string, unknown>) => {
    const values = (params ?? {}) as Record<string, string>;
    const href = (to as string).replace(/\$(\w+)/g, (_, name: string) => values[name] ?? '');
    return (
      <a href={href} {...rest}>
        {children as ReactNode}
      </a>
    );
  },
  useNavigate: () => router.navigate,
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: router.pathname, searchStr: '' } }),
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

function meWith(preferences: Partial<UserPreferences>, permissions: string[] = []): Me {
  return {
    id: '01JUSER0000000000000MARCIO',
    role: 'member',
    profile: { isAdministrator: false, permissions, reaches: {} },
    preferences: {
      theme: 'dark',
      boardId: null,
      taskTabs: [],
      tabMiddleClick: 'closeTab',
      openScreensInTabs: true,
      screenTabs: [],
      ...preferences,
    },
    sharedTabs: [],
  } as unknown as Me;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  router.pathname = '/equipes';
  router.navigate = vi.fn();
  vi.mocked(api.task).mockImplementation(
    async (number: number) => ({ number, title: `Tarefa ${number}`, typeId: null }) as never,
  );
  vi.mocked(api.taskTypes).mockResolvedValue({ items: [] } as never);
  vi.mocked(api.myTimer).mockResolvedValue(null as never);
  vi.mocked(api.board).mockResolvedValue({ id: 'b1', name: 'Sprint 12' } as never);
  vi.mocked(api.markShareOpened).mockResolvedValue(undefined);
  vi.mocked(api.updatePreferences).mockImplementation(async (changes) => changes as never);
  vi.mocked(api.user).mockResolvedValue({ id: 'p1', name: 'Ana Souza' } as never);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  sessionStorage.clear();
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

/** The strip's tabs, left to right, by the text of their links. */
const tabsInOrder = () =>
  [...container.querySelectorAll<HTMLAnchorElement>('.board-tab__link, .task-tab__link')].map(
    (link) => link.textContent?.trim(),
  );

const screenTab = (name: string) =>
  [...container.querySelectorAll<HTMLElement>('.screen-tab')].find((tab) =>
    tab.textContent?.includes(name),
  );

const storedScreenTabs = () => client.getQueryData<Me>(keys.me)!.preferences.screenTabs;

async function closeTab(name: string) {
  const button = screenTab(name)!.querySelector<HTMLButtonElement>('button')!;
  await act(async () => button.click());
  await settle();
}

test('with screen tabs off, stored screen tabs are not shown', async () => {
  await show(meWith({ openScreensInTabs: false, screenTabs: ['/equipes'] }));
  expect(container.querySelector('.screen-tab')).toBeNull();
});

test('screen tabs sit between the board tab and the task tabs, in the order opened', async () => {
  await show(meWith({ boardId: 'b1', screenTabs: ['/equipes', '/projetos'], taskTabs: [7] }));
  expect(tabsInOrder()).toEqual(['Sprint 12', 'Equipes', 'Projetos', '#7 Tarefa 7']);
});

test('the tab of the screen shown is the current one', async () => {
  await show(meWith({ screenTabs: ['/equipes', '/projetos'] }));
  const current = container.querySelector('.screen-tab [aria-current="page"]');
  expect(current?.textContent).toContain('Equipes');
});

test('a tab of one person is named after them', async () => {
  await show(meWith({ screenTabs: ['/pessoas/p1'] }));
  expect(screenTab('Ana Souza')).toBeTruthy();
  expect(api.user).toHaveBeenCalledWith('p1');
});

test('a tab whose page is gone is hidden, and is no neighbour to go to', async () => {
  vi.mocked(api.project).mockRejectedValue(new ApiError(404, 'not_found', 'Not found'));
  await show(meWith({ boardId: 'b1', screenTabs: ['/equipes', '/projetos/gone'] }));
  expect(container.querySelectorAll('.screen-tab')).toHaveLength(1);

  await closeTab('Equipes');
  expect(router.navigate).toHaveBeenCalledWith({
    to: '/boards/$boardId',
    params: { boardId: 'b1' },
  });
  expect(storedScreenTabs()).toEqual([]);
  // With only the board tab left, no separator after it.
  expect(container.querySelector('.tab-strip__separator')).toBeNull();
});

test('report tabs show only to people who may open Relatórios', async () => {
  await show(meWith({ screenTabs: ['/equipes', '/relatorios'] }));
  expect(screenTab('Relatórios')).toBeUndefined();
  act(() => root.unmount());
  root = createRoot(container);
  await show(meWith({ screenTabs: ['/equipes', '/relatorios'] }, ['reports.company']));
  expect(screenTab('Relatórios')).toBeTruthy();
});

test('a screen tab goes back to the address its screen was last at', async () => {
  rememberScreenTabAddress('/projetos?search=%22site%22');
  await show(meWith({ screenTabs: ['/equipes', '/projetos'] }));
  const link = screenTab('Projetos')!.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('/projetos?search=%22site%22');
  await act(async () => link.click());
  expect(router.navigate).toHaveBeenCalledWith({ href: '/projetos?search=%22site%22' });
});

test('a screen tab puts its screen back where it was scrolled', async () => {
  rememberScreenTabScroll('/projetos', { page: { top: 640, left: 0 } });
  await show(meWith({ screenTabs: ['/equipes', '/projetos'] }));
  await act(async () => screenTab('Projetos')!.querySelector('a')!.click());
  expect(restoreScrollPositions).toHaveBeenCalledWith('/projetos', { page: { top: 640, left: 0 } });
});

test('closing a tab not shown removes it and stays on the screen', async () => {
  await show(meWith({ screenTabs: ['/equipes', '/projetos'] }));
  await closeTab('Projetos');
  expect(storedScreenTabs()).toEqual(['/equipes']);
  expect(router.navigate).not.toHaveBeenCalled();
});

test('closing the tab shown goes to its right neighbour, where it was last', async () => {
  rememberScreenTabAddress('/projetos?search=%22site%22');
  await show(meWith({ screenTabs: ['/equipes', '/projetos'] }));
  await closeTab('Equipes');
  expect(storedScreenTabs()).toEqual(['/projetos']);
  expect(router.navigate).toHaveBeenCalledWith({ href: '/projetos?search=%22site%22' });
});

test('closing the only tab shown goes to the board, or to Quadros without a tab of its own', async () => {
  await show(meWith({ boardId: 'b1', screenTabs: ['/equipes'] }));
  await closeTab('Equipes');
  expect(router.navigate).toHaveBeenCalledWith({
    to: '/boards/$boardId',
    params: { boardId: 'b1' },
  });

  act(() => root.unmount());
  root = createRoot(container);
  router.navigate = vi.fn();
  await show(meWith({ screenTabs: ['/equipes'] }));
  await closeTab('Equipes');
  expect(router.navigate).toHaveBeenCalledWith({ to: '/boards', state: { noScreenTab: true } });
});

test('closing the last screen tab does not bring it back', async () => {
  router.pathname = '/boards';
  await show(meWith({ screenTabs: ['/boards'] }));
  await closeTab('Quadros');
  expect(storedScreenTabs()).toEqual([]);
  expect(router.navigate).not.toHaveBeenCalled();
});

test('a middle-button click closes a screen tab when the person chose so', async () => {
  await show(meWith({ screenTabs: ['/equipes', '/projetos'] }));
  const link = screenTab('Projetos')!.querySelector('a')!;
  await act(async () => {
    link.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
  });
  await settle();
  expect(storedScreenTabs()).toEqual(['/equipes']);
});
