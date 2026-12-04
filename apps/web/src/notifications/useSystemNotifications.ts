// Shows each new notification from the live socket as a system notification, when the person
// turned them on and is not looking at the app (systemNotifications.ts). Mounted once, by the bell
// in the top bar, which is there for as long as someone is signed in.
//
// Nothing is replayed after the live socket reconnects (live/socket.ts): what arrived while it was
// down shows in the bell when it reloads, not as a system notification.
import type { NotificationResponse } from '@rr/shared';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { onNotification } from '../live/socket.js';
import { usePreferences } from '../preferences.js';
import {
  shouldNotifySystem,
  showSystemNotification,
  systemNotificationText,
  systemPermission,
} from './systemNotifications.js';

/** `onOpen`: what a click on the system notification does (open its task). */
export function useSystemNotifications(onOpen: (notification: NotificationResponse) => void) {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  // The latest values without listening again each time they change.
  const latest = useRef({ t, isTurnedOn: preferences.systemNotifications, onOpen });
  latest.current = { t, isTurnedOn: preferences.systemNotifications, onOpen };

  useEffect(
    () =>
      onNotification((notification) => {
        const { t, isTurnedOn, onOpen } = latest.current;
        const isWanted = shouldNotifySystem({
          isTurnedOn,
          permission: systemPermission(),
          isPageHidden: document.visibilityState === 'hidden',
          hasFocus: document.hasFocus(),
        });
        if (!isWanted) return;
        showSystemNotification(systemNotificationText(t, notification), notification.id, () =>
          onOpen(notification),
        );
      }),
    [],
  );
}
