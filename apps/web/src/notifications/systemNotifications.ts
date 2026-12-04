// Notificações do sistema: new notifications also shown by the operating system (Windows' own
// notification centre), through the browser's Notification API. The owner reported on 2026-12-03
// that notifications never appeared there: until then the app only lit the bell.
//
// Only while a tab of the app is open: no push service and no third-party server. The live socket
// brings each new notification (live/socket.ts) and the tab shows it when the person is not
// looking at the app. Each person turns it on (preference `systemNotifications`); the browser
// asks for permission on that click, never on load, and each browser and address (localhost, the
// tunnel) keeps its own answer.
import type { NotificationResponse } from '@rr/shared';
import type { TFunction } from 'i18next';
import { notificationParts } from './notificationText.js';

/** The browser's answer, or `unsupported` where the page cannot show system notifications. */
export type SystemPermission = NotificationPermission | 'unsupported';

/** What `systemPermission` reads: the window, or a stand-in in tests. */
type NotificationScope = {
  Notification?: Pick<typeof Notification, 'permission'>;
  isSecureContext?: boolean;
};

/**
 * Whether this page may show system notifications. Browsers offer them only in a secure context:
 * https (the tunnel) or localhost; plain http to another host gets no API.
 */
export function systemPermission(scope: NotificationScope = globalThis): SystemPermission {
  if (!scope.Notification || !scope.isSecureContext) return 'unsupported';
  return scope.Notification.permission;
}

/**
 * Asks the browser for permission, once: after a yes or a no the browser never asks again (the
 * person changes it in the site's settings). Call it only from a click: browsers ignore or block
 * a request the page makes on its own.
 */
export async function askSystemPermission(): Promise<SystemPermission> {
  const permission = systemPermission();
  if (permission !== 'default') return permission;
  return Notification.requestPermission();
}

/**
 * Whether a new notification also goes to the system: the person turned them on, this browser
 * allows them, and the person is not looking at the app (its tab hidden, or another window in
 * front). While they look at it, the bell is enough.
 */
export function shouldNotifySystem({
  isTurnedOn,
  permission,
  isPageHidden,
  hasFocus,
}: {
  isTurnedOn: boolean;
  permission: SystemPermission;
  isPageHidden: boolean;
  hasFocus: boolean;
}): boolean {
  if (!isTurnedOn || permission !== 'granted') return false;
  return isPageHidden || !hasFocus;
}

export type SystemNotificationText = { title: string; body: string };

/** The task's title on top and the bell's sentence ("Rafael comentou em #42") under it. */
export function systemNotificationText(
  t: TFunction,
  notification: NotificationResponse,
): SystemNotificationText {
  const sentence = notificationParts(t, notification)
    .map((part) => part.text)
    .join('');
  return { title: notification.task.title, body: sentence };
}

/**
 * Shows one system notification. `tag` is the notification's id: every open tab of the app hears
 * the same notification, and the browser keeps one per tag, so the person sees it once. A click
 * brings the app's window forward and opens what the notification is about.
 */
export function showSystemNotification(
  text: SystemNotificationText,
  tag: string,
  onOpen: () => void,
): Notification {
  const notification = new Notification(text.title, {
    body: text.body,
    tag,
    icon: '/apple-touch-icon.png',
  });
  notification.onclick = (event) => {
    // Without this the browser may also focus some other tab of its own choosing.
    event.preventDefault();
    globalThis.focus();
    notification.close();
    onOpen();
  };
  return notification;
}
