// @vitest-environment happy-dom
// A task someone shared with the person (Compartilhar, owner request 2026-12-09): its tab glows
// and says who shared it until it is opened. A share heard live joins the strip at once; showing
// the task, or closing its tab, tells the server first. Requests are mocked.
import type { NotificationResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import '../i18n/index.js';
import { handleNotificationMessage } from '../live/socket.js';
import { keys } from '../queries.js';
import { useMarkShareOpened } from '../task/useSharedTabs.js';
import { TabStrip } from './TabStrip.js';

const router = vi.hoisted(() => ({ pathname: '/boards' }));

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
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: router.pathname } }),
}));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

const ana = { id: '01JUSER000000000000000ANA0', name: 'Ana Admin' };

const meWith = (taskTabs: number[], sharedTabs: Me['sharedTabs']) =>
  ({
    id: '01JUSER0000000000000MARCIO',
    role: 'member',
    preferences: { theme: 'dark', boardId: null, taskTabs },
    sharedTabs,
  }) as unknown as Me;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  router.pathname = '/boards';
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

const tabOf = (number: number) =>
  container.querySelector<HTMLAnchorElement>(`a[href="/tasks/${number}"]`)?.closest('.task-tab');

test('a tab shared and not opened glows and says who shared it, with the note', async () => {
  const sharedAt = '2026-12-09T12:00:00.000Z';
  await show(meWith([7, 8], [{ taskNumber: 8, sharedBy: ana, note: 'Olha', sharedAt }]));

  expect(tabOf(7)!.classList.contains('task-tab--shared')).toBe(false);
  expect(tabOf(8)!.classList.contains('task-tab--shared')).toBe(true);
  expect(tabOf(8)!.querySelector('a')!.title).toContain('Compartilhada por Ana Admin: “Olha”');
  expect(tabOf(8)!.textContent).toContain('Compartilhada por Ana Admin');
});

test('a share heard live joins the strip at once, glowing', async () => {
  await show(meWith([7], []));
  const notification: NotificationResponse = {
    id: 'n1',
    kind: 'shared',
    task: { number: 64263, title: 'Contrato' },
    actor: ana,
    commentId: null,
    automation: null,
    note: null,
    createdAt: '2026-12-09T12:00:00.000Z',
    readAt: null,
  };

  await act(async () => {
    handleNotificationMessage({ op: 'notification', notification });
  });
  await settle();

  expect(tabOf(64263)!.classList.contains('task-tab--shared')).toBe(true);
  expect(api.updatePreferences).not.toHaveBeenCalled();
});

// Final review (2026-12-09): the server no longer puts a shared tab back when a save leaves it out.
test('a share whose tab a save left out comes back once, glowing', async () => {
  const sharedAt = '2026-12-09T12:00:00.000Z';
  await show(meWith([7], [{ taskNumber: 8, sharedBy: ana, note: null, sharedAt }]));

  expect(tabOf(8)!.classList.contains('task-tab--shared')).toBe(true);

  // Closed some other way (moved into a window, say): it is not brought back again.
  await act(async () => {
    client.setQueryData<Me>(keys.me, (me) =>
      me ? { ...me, preferences: { ...me.preferences, taskTabs: [7] } } : me,
    );
  });
  await settle();
  expect(tabOf(8) ?? null).toBeNull();
});

test('a task screen anywhere (a window too) marks its share opened', async () => {
  const sharedAt = '2026-12-09T12:00:00.000Z';
  client.setQueryData(
    keys.me,
    meWith([8], [{ taskNumber: 8, sharedBy: ana, note: null, sharedAt }]),
  );
  function Shown() {
    useMarkShareOpened(8);
    return null;
  }

  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Shown />
      </QueryClientProvider>,
    );
  });
  await settle();

  expect(api.markShareOpened).toHaveBeenCalledWith(8);
  expect(client.getQueryData<Me>(keys.me)!.sharedTabs).toEqual([]);
});

test('showing the shared task tells the server it was opened, and the glow stops', async () => {
  router.pathname = '/tasks/8';
  const sharedAt = '2026-12-09T12:00:00.000Z';
  await show(meWith([8], [{ taskNumber: 8, sharedBy: ana, note: null, sharedAt }]));

  expect(api.markShareOpened).toHaveBeenCalledWith(8);
  expect(tabOf(8)!.classList.contains('task-tab--shared')).toBe(false);
});

test('closing a shared tab tells the server it was opened before the tabs are saved', async () => {
  const sharedAt = '2026-12-09T12:00:00.000Z';
  await show(meWith([7, 8], [{ taskNumber: 8, sharedBy: ana, note: null, sharedAt }]));

  await act(async () => {
    tabOf(8)!.querySelector<HTMLButtonElement>('.task-tab__close')!.click();
  });
  await settle();

  expect(api.markShareOpened).toHaveBeenCalledWith(8);
  expect(tabOf(8) ?? null).toBeNull();
});
