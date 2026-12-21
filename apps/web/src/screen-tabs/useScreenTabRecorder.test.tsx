// @vitest-environment happy-dom
// With "Abrir telas em abas" on, a screen the person opens joins the screen tabs; changing its
// filters writes nothing; the app's own moves (a skip mark) open no tab (useScreenTabRecorder.ts).
// Requests are mocked.
import type { UserPreferences } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import { keys } from '../queries.js';
import { skipScreenTabFor, takeScreenTabSkip } from './screenTabAddresses.js';
import { useScreenTabRecorder } from './useScreenTabRecorder.js';

const router = vi.hoisted(() => ({ pathname: '/boards', searchStr: '' }));

vi.mock('../api.js', () => ({ api: { me: vi.fn(), updatePreferences: vi.fn() } }));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: router.pathname, searchStr: router.searchStr } }),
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

async function visit(href: string) {
  const [pathname, search = ''] = href.split('?');
  router.pathname = pathname!;
  router.searchStr = search === '' ? '' : `?${search}`;
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Recorder />
      </QueryClientProvider>,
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
  takeScreenTabSkip('/boards');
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
  skipScreenTabFor('/boards');
  await visit('/boards');
  expect(preferences().screenTabs).toEqual([]);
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
