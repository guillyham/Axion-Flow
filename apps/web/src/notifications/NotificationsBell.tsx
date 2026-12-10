// The notifications bell in the top bar (spec §26, plan W4; board.dc.html): a red dot while
// anything is unread, and a panel with the newest notifications. Opening one goes to its task (the
// task screen opens its tab) and marks it read; "Marcar todas como lidas" reads them all. New ones
// arrive on the live socket, which reloads the list, and, when the person turned on "Notificações
// do sistema" at the panel's foot, also show as the system's own notifications.
import type { NotificationResponse } from '@rr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { Bell } from '../components/icons.js';
import { onNotification } from '../live/socket.js';
import { keys, notificationsQuery } from '../queries.js';
import { useWhenText } from '../task/useWhenText.js';
import { notificationNote, notificationParts } from './notificationText.js';
import { useDismiss } from '../components/useDismiss.js';
import { SystemNotificationsToggle } from './SystemNotificationsToggle.js';
import { useSystemNotifications } from './useSystemNotifications.js';
import { useScreenPlacement } from '../components/useScreenPlacement.js';

function NotificationItem({
  notification,
  onOpen,
}: {
  notification: NotificationResponse;
  onOpen: (notification: NotificationResponse) => void;
}) {
  const { t } = useTranslation();
  const when = useWhenText('comment');
  const parts = notificationParts(t, notification);
  const note = notificationNote(notification);
  const sentence = parts.map((part) => part.text).join('');
  const unread = notification.readAt === null;
  return (
    <li className={unread ? 'notification notification--unread' : 'notification'}>
      <Link
        to="/tasks/$number"
        params={{ number: String(notification.task.number) }}
        className="notification__link"
        aria-label={note ? `${sentence}: ${note}` : sentence}
        onClick={() => onOpen(notification)}
      >
        <span className="notification__dot" aria-hidden="true" />
        <span className="notification__body">
          <span className="notification__text">
            {parts.map((part, index) =>
              part.strong ? <strong key={index}>{part.text}</strong> : part.text,
            )}
          </span>
          {note && <span className="notification__note">{note}</span>}
          <span className="notification__when">{when(notification.createdAt)}</span>
        </span>
      </Link>
    </li>
  );
}

export function NotificationsBell() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const notifications = useQuery(notificationsQuery);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hide = useCallback((byKey: boolean) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  }, []);
  const root = useDismiss(open, hide);
  // Under the bell and inside the window: in a narrow window the 400 px panel hung off its left edge.
  const panel = useScreenPlacement(open, button);

  const reload = useCallback(
    () => queryClient.invalidateQueries({ queryKey: keys.notifications }),
    [queryClient],
  );
  useEffect(() => onNotification(() => void reload()), [reload]);

  const openNotification = (notification: NotificationResponse) => {
    setOpen(false);
    if (notification.readAt === null) {
      void api.readNotification(notification.id).finally(reload);
    }
  };
  // A click on a system notification does what a click on the bell's item does.
  const navigate = useNavigate();
  useSystemNotifications((notification) => {
    openNotification(notification);
    void navigate({ to: '/tasks/$number', params: { number: String(notification.task.number) } });
  });
  const readAll = () => {
    void api.readAllNotifications().finally(reload);
  };

  const unreadCount = notifications.data?.unreadCount ?? 0;
  const items = notifications.data?.items ?? [];
  return (
    <div className="bell" ref={root}>
      <button
        ref={button}
        type="button"
        className="icon-button bell__button"
        aria-label={t('notifications.bellUnread', { count: unreadCount })}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((isOpen) => !isOpen)}
      >
        <Bell />
        {unreadCount > 0 && <span className="bell__dot" aria-hidden="true" />}
      </button>
      {open && (
        <div
          className="bell__panel"
          role="dialog"
          aria-label={t('notifications.title')}
          ref={panel.list}
          style={panel.placement}
        >
          <div className="bell__header">
            <span className="bell__title">{t('notifications.title')}</span>
            <button
              type="button"
              className="bell__read-all"
              onClick={readAll}
              disabled={unreadCount === 0}
            >
              {t('notifications.readAll')}
            </button>
          </div>
          {items.length === 0 ? (
            <p className="bell__empty">{t('notifications.empty')}</p>
          ) : (
            <ul className="bell__list">
              {items.map((notification) => (
                <NotificationItem
                  key={notification.id}
                  notification={notification}
                  onOpen={openNotification}
                />
              ))}
            </ul>
          )}
          <SystemNotificationsToggle />
        </div>
      )}
    </div>
  );
}
