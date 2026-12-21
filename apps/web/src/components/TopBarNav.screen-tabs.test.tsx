// @vitest-environment happy-dom
// With "Abrir telas em abas" on, a top bar section whose screen is open as a tab goes to that tab,
// at the address the screen was last at, so the top bar and the tab agree (screen-tabs/).
import type { UserPreferences } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Me } from '../api.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { rememberScreenTabAddress } from '../screen-tabs/screenTabAddresses.js';
import { TopBarNav } from './TopBarNav.js';

const router = vi.hoisted(() => ({ pathname: '/boards/b1', push: vi.fn() }));

vi.mock('../api.js', () => ({ api: { me: vi.fn() } }));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: Record<string, unknown>) => (
    <a href={to as string} {...rest}>
      {children as ReactNode}
    </a>
  ),
  useRouter: () => ({ history: { push: router.push } }),
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: router.pathname, searchStr: '' } }),
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

function meWith(preferences: Partial<UserPreferences>): Me {
  return {
    id: '01JUSER0000000000000MARCIO',
    role: 'member',
    profile: { isAdministrator: false, permissions: [], reaches: {} },
    preferences: { theme: 'dark', boardId: null, taskTabs: [], screenTabs: [], ...preferences },
    sharedTabs: [],
  } as unknown as Me;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  router.push = vi.fn();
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

async function show(me: Me) {
  client.setQueryData(keys.me, me);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <TopBarNav />
      </QueryClientProvider>,
    );
  });
}

const link = (name: string) =>
  [...container.querySelectorAll<HTMLAnchorElement>('a')].find(
    (anchor) => anchor.textContent === name,
  )!;

async function openEmpresa() {
  const button = container.querySelector<HTMLButtonElement>('.empresa__button')!;
  await act(async () => button.click());
}

test('a section open as a tab goes to where its screen was last', async () => {
  rememberScreenTabAddress('/equipes?team=%22t1%22');
  rememberScreenTabAddress('/projetos?search=%22site%22');
  await show(meWith({ openScreensInTabs: true, screenTabs: ['/equipes', '/projetos'] }));
  expect(link('Equipes').getAttribute('href')).toBe('/equipes?team=%22t1%22');
  await openEmpresa();
  expect(link('Projetos').getAttribute('href')).toBe('/projetos?search=%22site%22');

  await act(async () => link('Equipes').click());
  expect(router.push).toHaveBeenCalledWith('/equipes?team=%22t1%22');
});

test('a section with no tab, or with screen tabs off, goes to its plain address', async () => {
  rememberScreenTabAddress('/equipes?team=%22t1%22');
  rememberScreenTabAddress('/projetos?search=%22site%22');
  await show(meWith({ openScreensInTabs: false, screenTabs: ['/equipes', '/projetos'] }));
  expect(link('Equipes').getAttribute('href')).toBe('/equipes');
  await openEmpresa();
  expect(link('Projetos').getAttribute('href')).toBe('/projetos');

  act(() => root.unmount());
  root = createRoot(container);
  await show(meWith({ openScreensInTabs: true, screenTabs: ['/projetos'] }));
  expect(link('Equipes').getAttribute('href')).toBe('/equipes');
});
