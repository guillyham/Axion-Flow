// @vitest-environment happy-dom
// A new notification from the live socket becomes a system notification only when the person
// turned them on and is not looking at the app; a click on it opens its task. Notification is
// mocked, and the live message is handed in as the socket would (handleNotificationMessage).
import { normalisePreferences, type NotificationResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { handleNotificationMessage } from '../live/socket.js';
import { keys } from '../queries.js';
import { useSystemNotifications } from './useSystemNotifications.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const assigned: NotificationResponse = {
  id: 'n7',
  kind: 'assigned',
  task: { number: 42, title: 'Revisar contrato' },
  actor: { id: 'u2', name: 'Rafael' },
  commentId: null,
  automation: null,
  note: null,
  createdAt: '2026-12-03T12:00:00.000Z',
  readAt: null,
};

type Shown = { title: string; options: NotificationOptions; onclick: ((e: Event) => void) | null };

function stubGrantedNotifications(): Shown[] {
  const shown: Shown[] = [];
  class FakeNotification {
    static permission = 'granted';
    onclick: ((event: Event) => void) | null = null;
    close = vi.fn();
    constructor(title: string, options: NotificationOptions) {
      shown.push(this as unknown as Shown);
      Object.assign(this, { title, options });
    }
  }
  vi.stubGlobal('Notification', FakeNotification);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('focus', vi.fn());
  return shown;
}

function lookingAtTheApp(isLooking: boolean) {
  vi.spyOn(document, 'hasFocus').mockReturnValue(isLooking);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(isLooking ? 'visible' : 'hidden');
}

function Listener({ onOpen }: { onOpen: (notification: NotificationResponse) => void }) {
  useSystemNotifications(onOpen);
  return null;
}

function listen(systemNotifications: boolean, onOpen = vi.fn()) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(keys.me, {
    id: 'u1',
    preferences: normalisePreferences({ systemNotifications }),
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <Listener onOpen={onOpen} />
      </QueryClientProvider>,
    ),
  );
  return onOpen;
}

test('a new notification while the tab is hidden shows as a system notification', () => {
  const shown = stubGrantedNotifications();
  lookingAtTheApp(false);
  listen(true);

  handleNotificationMessage({ op: 'notification', notification: assigned });

  expect(shown).toHaveLength(1);
  expect(shown[0]!.title).toBe('Revisar contrato');
  expect(shown[0]!.options).toMatchObject({ body: 'Rafael atribuiu você a #42', tag: 'n7' });
});

test('clicking the system notification opens its notification', () => {
  const shown = stubGrantedNotifications();
  lookingAtTheApp(false);
  const onOpen = listen(true);

  handleNotificationMessage({ op: 'notification', notification: assigned });
  shown[0]!.onclick!(new Event('click', { cancelable: true }));

  expect(onOpen).toHaveBeenCalledWith(assigned);
});

test('while the person is looking at the app, only the bell tells them', () => {
  const shown = stubGrantedNotifications();
  lookingAtTheApp(true);
  listen(true);

  handleNotificationMessage({ op: 'notification', notification: assigned });

  expect(shown).toHaveLength(0);
});

test('nothing reaches the system when the person did not turn it on', () => {
  const shown = stubGrantedNotifications();
  lookingAtTheApp(false);
  listen(false);

  handleNotificationMessage({ op: 'notification', notification: assigned });

  expect(shown).toHaveLength(0);
});
