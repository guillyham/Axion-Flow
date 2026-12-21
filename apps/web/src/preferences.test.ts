import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { MAX_TASK_TABS, type UserPreferences } from '@rr/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from './api.js';
import {
  closeTaskTab,
  createPreferencesSaver,
  flushWhenPageHides,
  nextAfterClose,
  openTaskTab,
  SAVE_DELAY_MS,
} from './preferences.js';
import { keys, meQuery } from './queries.js';

describe('openTaskTab', () => {
  it('appends a number that is not open yet', () => {
    expect(openTaskTab([4, 2], 7, 2)).toEqual([4, 2, 7]);
  });

  it('keeps the order when the number is already open', () => {
    const tabs = [4, 2, 7];
    expect(openTaskTab(tabs, 2, 7)).toEqual([4, 2, 7]);
  });

  it(`at ${MAX_TASK_TABS} tabs a shared tab not opened yet is not the one dropped`, () => {
    const full = Array.from({ length: MAX_TASK_TABS }, (_, i) => i + 1);
    const next = openTaskTab(full, 100, 5, new Set([1, 2]));
    expect(next).toHaveLength(MAX_TASK_TABS);
    expect(next.slice(0, 2)).toEqual([1, 2]);
    expect(next).not.toContain(3);
    expect(next.at(-1)).toBe(100);
  });

  it(`at ${MAX_TASK_TABS} tabs drops the leftmost one that is not active`, () => {
    const full = Array.from({ length: MAX_TASK_TABS }, (_, i) => i + 1);
    const next = openTaskTab(full, 100, 1);
    expect(next).toHaveLength(MAX_TASK_TABS);
    expect(next[0]).toBe(1);
    expect(next).not.toContain(2);
    expect(next.at(-1)).toBe(100);
  });

  it(`at ${MAX_TASK_TABS} tabs with no active tab drops the leftmost`, () => {
    const full = Array.from({ length: MAX_TASK_TABS }, (_, i) => i + 1);
    const next = openTaskTab(full, 100, null);
    expect(next).toHaveLength(MAX_TASK_TABS);
    expect(next[0]).toBe(2);
    expect(next.at(-1)).toBe(100);
  });
});

describe('closeTaskTab', () => {
  it('removes the number and keeps the rest in order', () => {
    expect(closeTaskTab([1, 2, 3], 2)).toEqual([1, 3]);
  });

  it('leaves the list alone for a number that is not open', () => {
    expect(closeTaskTab([1, 2, 3], 9)).toEqual([1, 2, 3]);
  });
});

describe('nextAfterClose', () => {
  it('goes to the right neighbour', () => {
    expect(nextAfterClose([1, 2, 3], 2)).toBe(3);
  });

  it('goes to the left neighbour when closing the last tab', () => {
    expect(nextAfterClose([1, 2, 3], 3)).toBe(2);
  });

  it('answers null (go to the board) when closing the only tab', () => {
    expect(nextAfterClose([5], 5)).toBeNull();
  });

  it('answers null for a number that is not open', () => {
    expect(nextAfterClose([1, 2], 9)).toBeNull();
  });
});

const me: Me = {
  id: 'u1',
  name: 'Ana',
  username: 'ana',
  email: 'ana@example.com',
  role: 'member',
  profile: { id: 'membro', name: 'Membro', isAdministrator: false, permissions: [], reaches: {} },
  photoUrl: null,
  setupAccountExists: false,
  isSetupAccount: false,
  mustChangePassword: false,
  preferences: {
    theme: 'dark',
    boardId: null,
    taskTabs: [],
    openDoneStages: [],
    onlyMyTasks: false,
    systemNotifications: false,
    hiddenCardFieldsByBoard: {},
    projectListColumns: null,
    clientListColumns: null,
    openTasksIn: 'goToTab',
    descriptionAutosaveMinutes: 5,
    priorityOnPlay: 'staysFirst',
    tabMiddleClick: 'closeTab',
    closeModalsOnOutsideClick: false,
    openScreensInTabs: false,
    screenTabs: [],
  },
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createPreferencesSaver', () => {
  let queryClient: QueryClient;
  let fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;

  beforeEach(() => {
    vi.useFakeTimers();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(keys.me, me);
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      jsonResponse(200, { ...me.preferences, ...JSON.parse(String(init?.body)) }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const cached = () => queryClient.getQueryData<Me>(keys.me)!.preferences;

  it('writes the change into the me cache at once', () => {
    const saver = createPreferencesSaver(queryClient);
    saver.update({ taskTabs: [3] });
    expect(cached()).toEqual({
      theme: 'dark',
      boardId: null,
      taskTabs: [3],
      openDoneStages: [],
      onlyMyTasks: false,
      systemNotifications: false,
      hiddenCardFieldsByBoard: {},
      projectListColumns: null,
      clientListColumns: null,
      openTasksIn: 'goToTab',
      descriptionAutosaveMinutes: 5,
      priorityOnPlay: 'staysFirst',
      tabMiddleClick: 'closeTab',
      closeModalsOnOutsideClick: false,
      openScreensInTabs: false,
      screenTabs: [],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it(`merges two changes within ${SAVE_DELAY_MS} ms into one PATCH`, async () => {
    const saver = createPreferencesSaver(queryClient);
    saver.update({ taskTabs: [3] });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 100);
    saver.update({ boardId: '01JBOARD000000000000000000' });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/me/preferences');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(String(init?.body))).toEqual({
      taskTabs: [3],
      boardId: '01JBOARD000000000000000000',
    });
  });

  it('saves at once when immediate, together with what was pending', async () => {
    const saver = createPreferencesSaver(queryClient);
    saver.update({ taskTabs: [3] });
    saver.update({ theme: 'light' }, { immediate: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({
      taskTabs: [3],
      theme: 'light',
    });
    expect(cached().theme).toBe('light');

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refetches me when the save fails, so the server value wins', async () => {
    const server: UserPreferences = {
      theme: 'dark',
      boardId: null,
      taskTabs: [8],
      openDoneStages: [],
      onlyMyTasks: false,
      systemNotifications: false,
      hiddenCardFieldsByBoard: {},
      projectListColumns: null,
      clientListColumns: null,
      openTasksIn: 'goToTab',
      descriptionAutosaveMinutes: 5,
      priorityOnPlay: 'staysFirst',
      tabMiddleClick: 'closeTab',
      closeModalsOnOutsideClick: false,
      openScreensInTabs: false,
      screenTabs: [],
    };
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/me/preferences')
        ? jsonResponse(500, { error: { code: 'internal', message: 'boom' } })
        : jsonResponse(200, { ...me, preferences: server }),
    );
    // An observer keeps the query active, as a mounted screen does.
    const unsubscribe = new QueryObserver(queryClient, {
      ...meQuery,
      staleTime: Infinity,
    }).subscribe(() => {});

    const saver = createPreferencesSaver(queryClient);
    saver.update({ theme: 'light' }, { immediate: true });
    expect(cached().theme).toBe('light');
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(cached()).toEqual(server));

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/me/preferences',
      '/api/v1/auth/me',
    ]);
    unsubscribe();
  });

  describe('flushWhenPageHides (regression: a tab opened just before a reload was lost)', () => {
    const lastBody = () => JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body));

    it('sends the pending change at once, with keepalive, when the page goes away', async () => {
      const saver = createPreferencesSaver(queryClient);
      const page = new EventTarget();
      flushWhenPageHides(saver, page, () => false);
      saver.update({ taskTabs: [3] });

      page.dispatchEvent(new Event('pagehide'));
      await vi.advanceTimersByTimeAsync(0);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]![1]?.keepalive).toBe(true);
      expect(lastBody()).toEqual({ taskTabs: [3] });
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('sends when the page becomes hidden, not when it becomes visible', async () => {
      const saver = createPreferencesSaver(queryClient);
      const page = new EventTarget();
      let hidden = false;
      flushWhenPageHides(saver, page, () => hidden);
      saver.update({ taskTabs: [4] });

      page.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).not.toHaveBeenCalled();

      hidden = true;
      page.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(lastBody()).toEqual({ taskTabs: [4] });
    });

    it('sends nothing when nothing is pending, and stops listening when told to', async () => {
      const saver = createPreferencesSaver(queryClient);
      const page = new EventTarget();
      const stop = flushWhenPageHides(saver, page, () => true);

      page.dispatchEvent(new Event('pagehide'));
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).not.toHaveBeenCalled();

      stop();
      saver.update({ taskTabs: [5] });
      page.dispatchEvent(new Event('pagehide'));
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
