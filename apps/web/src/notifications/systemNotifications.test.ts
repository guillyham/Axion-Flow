// Notificações do sistema (owner report 2026-12-03: notifications never reached Windows' own
// notifications, because the app only lit the bell). The browser's Notification API is mocked
// here: these tests show when the app asks, when it shows one and what a click on one does.
import type { NotificationResponse } from '@rr/shared';
import i18next from 'i18next';
import { afterEach, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import {
  askSystemPermission,
  shouldNotifySystem,
  showSystemNotification,
  systemNotificationText,
  systemPermission,
} from './systemNotifications.js';

/** A stand-in for the browser's `Notification`, remembering every one shown. */
function fakeNotificationApi(permission: NotificationPermission, answer = permission) {
  const shown: FakeNotification[] = [];
  class FakeNotification {
    static permission = permission;
    static requestPermission = vi.fn(async () => {
      FakeNotification.permission = answer;
      return answer;
    });
    onclick: ((event: Event) => void) | null = null;
    close = vi.fn();
    constructor(
      public title: string,
      public options: NotificationOptions,
    ) {
      shown.push(this);
    }
  }
  return { FakeNotification, shown };
}

const comment: NotificationResponse = {
  id: 'n1',
  kind: 'comment',
  task: { number: 42, title: 'Revisar contrato' },
  actor: { id: 'u2', name: 'Rafael' },
  commentId: 'c1',
  automation: null,
  note: null,
  createdAt: '2026-12-03T12:00:00.000Z',
  readAt: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('systemPermission', () => {
  test('is unsupported when the browser has no Notification API', () => {
    expect(systemPermission({ isSecureContext: true })).toBe('unsupported');
  });

  test('is unsupported on a page that is not a secure context (plain http to another host)', () => {
    const { FakeNotification } = fakeNotificationApi('granted');
    expect(systemPermission({ Notification: FakeNotification, isSecureContext: false })).toBe(
      'unsupported',
    );
  });

  test("is the browser's answer on https or localhost", () => {
    const { FakeNotification } = fakeNotificationApi('denied');
    expect(systemPermission({ Notification: FakeNotification, isSecureContext: true })).toBe(
      'denied',
    );
  });
});

describe('askSystemPermission', () => {
  test('asks the browser and returns its answer', async () => {
    const { FakeNotification } = fakeNotificationApi('default', 'granted');
    vi.stubGlobal('Notification', FakeNotification);
    vi.stubGlobal('isSecureContext', true);

    expect(await askSystemPermission()).toBe('granted');
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
  });

  test('does not ask again once the browser said yes or no', async () => {
    const { FakeNotification } = fakeNotificationApi('denied');
    vi.stubGlobal('Notification', FakeNotification);
    vi.stubGlobal('isSecureContext', true);

    expect(await askSystemPermission()).toBe('denied');
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });

  test('answers unsupported without the API', async () => {
    vi.stubGlobal('isSecureContext', true);
    expect(await askSystemPermission()).toBe('unsupported');
  });
});

describe('shouldNotifySystem', () => {
  const lookingAway = { isTurnedOn: true, permission: 'granted', isPageHidden: true } as const;

  test('shows one while the tab is hidden', () => {
    expect(shouldNotifySystem({ ...lookingAway, hasFocus: false })).toBe(true);
  });

  test('shows one while the tab is visible but another window has the focus', () => {
    expect(shouldNotifySystem({ ...lookingAway, isPageHidden: false, hasFocus: false })).toBe(true);
  });

  test('shows none while the person is looking at the app: the bell is enough', () => {
    expect(shouldNotifySystem({ ...lookingAway, isPageHidden: false, hasFocus: true })).toBe(false);
  });

  test('shows none when the person did not turn them on', () => {
    expect(shouldNotifySystem({ ...lookingAway, isTurnedOn: false, hasFocus: false })).toBe(false);
  });

  test('shows none when this browser is not allowed to', () => {
    for (const permission of ['default', 'denied', 'unsupported'] as const) {
      expect(shouldNotifySystem({ ...lookingAway, permission, hasFocus: false })).toBe(false);
    }
  });
});

test('systemNotificationText: the task title on top, the bell sentence under it', () => {
  expect(systemNotificationText(i18next.t, comment)).toEqual({
    title: 'Revisar contrato',
    body: 'Rafael comentou em #42',
  });
});

test("systemNotificationText: a personal automation's notification names the rule", () => {
  const fromRule: NotificationResponse = {
    ...comment,
    kind: 'automation',
    actor: null,
    commentId: null,
    automation: { id: 'r1', name: 'Me avise de menções' },
  };
  expect(systemNotificationText(i18next.t, fromRule)).toEqual({
    title: 'Revisar contrato',
    body: 'Sua automação Me avise de menções agiu em #42',
  });
});

describe('showSystemNotification', () => {
  test('shows one per notification id, so two open tabs make one, not two', () => {
    const { FakeNotification, shown } = fakeNotificationApi('granted');
    vi.stubGlobal('Notification', FakeNotification);

    showSystemNotification(
      { title: 'Revisar contrato', body: 'Rafael comentou em #42' },
      'n1',
      () => {},
    );

    expect(shown).toHaveLength(1);
    expect(shown[0]!.title).toBe('Revisar contrato');
    expect(shown[0]!.options).toMatchObject({ body: 'Rafael comentou em #42', tag: 'n1' });
  });

  test('a click brings the app forward, closes the notification and opens what it is about', () => {
    const { FakeNotification, shown } = fakeNotificationApi('granted');
    vi.stubGlobal('Notification', FakeNotification);
    const focus = vi.fn();
    vi.stubGlobal('focus', focus);
    const onOpen = vi.fn();

    showSystemNotification({ title: 'Revisar contrato', body: '…' }, 'n1', onOpen);
    const click = new Event('click', { cancelable: true });
    shown[0]!.onclick!(click);

    expect(click.defaultPrevented).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(shown[0]!.close).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
