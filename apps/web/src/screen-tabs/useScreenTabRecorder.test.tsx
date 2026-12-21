// @vitest-environment happy-dom
// With "Abrir telas em abas" on, a screen the person opens joins the screen tabs; changing its
// filters writes nothing; the app's own moves (marked in the history entry) open no tab; leaving
// a screen remembers its scroll (useScreenTabRecorder.ts). Rendered in StrictMode, as the app is,
// so effects run twice. Requests are mocked.
import type { UserPreferences } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import { keys } from '../queries.js';
import { screenTabScroll } from './screenTabAddresses.js';
import { useScreenTabRecorder } from './useScreenTabRecorder.js';

const router = vi.hoisted(() => ({
  pathname: '/boards',
  searchStr: '',
  state: {} as Record<string, unknown>,
  beforeNavigate: [] as ((event: unknown) => void)[],
}));

vi.mock('../components/pageScroll.js', async () => ({
  ...(await vi.importActual<object>('../components/pageScroll.js')),
  scrollPositions: () => ({ page: { top: 480, left: 0 } }),
}));

vi.mock('../api.js', () => ({ api: { me: vi.fn(), updatePreferences: vi.fn() } }));

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({
    subscribe: (_event: string, listener: (event: unknown) => void) => {
      router.beforeNavigate.push(listener);
      return () => {
        router.beforeNavigate = router.beforeNavigate.filter((other) => other !== listener);
      };
    },
  }),
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({
      location: { pathname: router.pathname, searchStr: router.searchStr, state: router.state },
    }),
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

function Recorder() {
  useScreenTabRecorder();
  return null;
}

function meWith(preferences: Partial<UserPreferences>): Me {
  return {
    id: '01JUSER0000000000000MARCIO',
    role: 'member',
    preferences: { theme: 'dark', boardId: null, taskTabs: [], screenTabs: [], ...preferences },
    sharedTabs: [],
  } as unknown as Me;
}

const preferences = () => client.getQueryData<Me>(keys.me)!.preferences;

async function visit(href: string, state: Record<string, unknown> = {}) {
  const [pathname, search = ''] = href.split('?');
  router.pathname = pathname!;
  router.searchStr = search === '' ? '' : `?${search}`;
  router.state = state;
  await act(async () => {
    root.render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <Recorder />
        </QueryClientProvider>
      </StrictMode>,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
  sessionStorage.clear();
  router.beforeNavigate = [];
  vi.resetAllMocks();
});

test('with screen tabs off, opening screens opens no tab', async () => {
  client.setQueryData(keys.me, meWith({ openScreensInTabs: false }));
  await visit('/equipes');
  await visit('/pessoas/p1');
  expect(preferences().screenTabs).toEqual([]);
});

test('with screen tabs on, each screen opened joins the tabs in order', async () => {
  client.setQueryData(keys.me, meWith({ openScreensInTabs: true }));
  await visit('/equipes');
  await visit('/pessoas/p1');
  await visit('/boards/b1');
  await visit('/equipes');
  expect(preferences().screenTabs).toEqual(['/equipes', '/pessoas/p1']);
});

test('changing filters on an open tab saves nothing', async () => {
  client.setQueryData(keys.me, meWith({ openScreensInTabs: true }));
  await visit('/projetos?search=%22a%22');
  const afterOpening = preferences();
  await visit('/projetos?search=%22ab%22');
  expect(preferences()).toBe(afterOpening);
  expect(preferences().screenTabs).toEqual(['/projetos']);
});

test('a screen the app went to by itself opens no tab', async () => {
  client.setQueryData(keys.me, meWith({ openScreensInTabs: true }));
  await visit('/boards', { noScreenTab: true });
  expect(preferences().screenTabs).toEqual([]);
  // The person's own visit later still opens it.
  await visit('/equipes');
  await visit('/boards');
  expect(preferences().screenTabs).toEqual(['/equipes', '/boards']);
});

test('leaving a screen remembers how far it was scrolled, for its tab', async () => {
  client.setQueryData(keys.me, meWith({ openScreensInTabs: true }));
  await visit('/projetos');
  for (const listener of router.beforeNavigate) {
    listener({ pathChanged: true, fromLocation: { pathname: '/projetos' } });
  }
  expect(screenTabScroll('/projetos')).toEqual({ page: { top: 480, left: 0 } });
  for (const listener of router.beforeNavigate) {
    listener({ pathChanged: true, fromLocation: { pathname: '/tasks/3' } });
  }
  expect(screenTabScroll('/tasks/3')).toEqual({});
});

test('turning screen tabs on while on a screen opens its tab', async () => {
  client.setQueryData(keys.me, meWith({ openScreensInTabs: false }));
  await visit('/equipes');
  await act(async () => {
    client.setQueryData(keys.me, meWith({ openScreensInTabs: true }));
    // The query's subscribers hear of the change on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(preferences().screenTabs).toEqual(['/equipes']);
});
