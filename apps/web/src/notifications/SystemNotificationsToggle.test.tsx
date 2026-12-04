// @vitest-environment happy-dom
// "Notificações do sistema" at the foot of the bell's panel: the browser asks for permission only
// when the person clicks the switch, the choice is saved as their preference, and a blocked or
// unsupported browser says so instead of failing quietly. Notification and fetch are mocked.
import { normalisePreferences } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { SystemNotificationsToggle } from './SystemNotificationsToggle.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

/** The browser's Notification API, answering `answer` when asked. */
function stubNotificationApi(permission: NotificationPermission, answer = permission) {
  const shown: { title: string; options: NotificationOptions }[] = [];
  class FakeNotification {
    static permission = permission;
    static requestPermission = vi.fn(async () => {
      FakeNotification.permission = answer;
      return answer;
    });
    onclick = null;
    close = vi.fn();
    constructor(title: string, options: NotificationOptions) {
      shown.push({ title, options });
    }
  }
  vi.stubGlobal('Notification', FakeNotification);
  vi.stubGlobal('isSecureContext', true);
  return { FakeNotification, shown };
}

/** `PATCH /me/preferences`, remembering every body sent. */
function stubPreferencesSave() {
  const saved: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const changes = JSON.parse(String(init.body));
      saved.push(changes);
      return new Response(JSON.stringify(normalisePreferences(changes)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return saved;
}

function showToggle(systemNotifications = false) {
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
        <SystemNotificationsToggle />
      </QueryClientProvider>,
    ),
  );
  return container.querySelector<HTMLInputElement>('input[role="switch"]')!;
}

test('turning it on asks the browser, saves the choice and shows one notification at once', async () => {
  const { FakeNotification, shown } = stubNotificationApi('default', 'granted');
  const saved = stubPreferencesSave();
  const toggle = showToggle();
  expect(toggle.checked).toBe(false);
  expect(FakeNotification.requestPermission).not.toHaveBeenCalled();

  await act(async () => toggle.click());

  expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
  expect(saved).toEqual([{ systemNotifications: true }]);
  expect(toggle.checked).toBe(true);
  expect(shown).toEqual([
    {
      title: 'Axion Flow',
      options: expect.objectContaining({
        body: 'Pronto: as novas notificações vão aparecer aqui.',
      }),
    },
  ]);
  expect(container.textContent).toContain('Configurações › Sistema › Notificações');
});

test('when the browser says no, the switch stays off, nothing is saved and the panel says why', async () => {
  stubNotificationApi('default', 'denied');
  const saved = stubPreferencesSave();
  const toggle = showToggle();

  await act(async () => toggle.click());

  expect(saved).toEqual([]);
  expect(toggle.checked).toBe(false);
  expect(toggle.disabled).toBe(true);
  expect(container.textContent).toContain('O navegador bloqueou as notificações deste endereço');
});

test('turned on in another browser, it shows off here until this browser allows it', () => {
  stubNotificationApi('default');
  stubPreferencesSave();
  const toggle = showToggle(true);
  expect(toggle.checked).toBe(false);
  expect(toggle.disabled).toBe(false);
});

test('turning it off saves the choice without asking the browser', async () => {
  const { FakeNotification } = stubNotificationApi('granted');
  const saved = stubPreferencesSave();
  const toggle = showToggle(true);
  expect(toggle.checked).toBe(true);

  act(() => toggle.click());

  // Regression: off at once, not a moment later when the saved preference reaches React (the
  // switch used to flick back on until then).
  expect(toggle.checked).toBe(false);
  await act(async () => {});
  expect(saved).toEqual([{ systemNotifications: false }]);
  expect(toggle.checked).toBe(false);
  expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
});

test('on a page that cannot show them (no secure context), the switch is off and says so', () => {
  vi.stubGlobal('isSecureContext', false);
  const toggle = showToggle(true);
  expect(toggle.checked).toBe(false);
  expect(toggle.disabled).toBe(true);
  expect(container.textContent).toContain('Este navegador não mostra notificações do sistema');
});
