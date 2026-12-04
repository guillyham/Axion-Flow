// The live socket (`/api/v1/live`, apps/api/src/realtime). The web app opens one for as long as
// someone is signed in, on the `company` topic (LiveConnection.tsx); the browser sends the session
// cookie itself.
//
// - On open: subscribe, then `onEvent(null)` — nothing is replayed after a reconnect, so the
//   caller reloads what may have changed meanwhile.
// - On `event`: `onEvent(event)`.
// - Close 4401 (logged out, session revoked): no reconnect; `onUnauthenticated()`.
// - Any other close: reconnect after 1 s, doubling up to 10 s; back to 1 s once a socket opens.
// - `notification` (spec §26): the server sends the person's new notifications on every one of
//   their sockets, whatever the topic; they go to the `onNotification` listeners (the bell).
// - `permissions_changed` (spec §23): someone's permission profile changed in the company; the
//   `onPermissionsChanged` listeners read the person's permissions again (permissions/refresh.ts).
// - `access_changed`: the person may have gained or lost a board (a team ticked or unticked in
//   Acesso, …); the `onAccessChanged` listeners read the boards again (board-list/accessRefresh.ts).
// - A socket with no topic (`useLive(null, …)`) hears only those three.
import type { NotificationResponse } from '@rr/shared';
import { useEffect, useRef, useState } from 'react';

export const CLOSE_UNAUTHENTICATED = 4401;
export const RECONNECT_MIN_MS = 1_000;
export const RECONNECT_MAX_MS = 10_000;

export type LiveEvent = {
  id: string;
  type: string;
  entityType: string;
  entityId: string;
  payload: unknown;
  occurredAt: string;
  actor: { kind: string; id: string };
  /** On the `company` topic: which task and boards the event is about (company-topic.ts). */
  subject?: { taskNumber?: number; boardIds?: string[] };
};

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'closed';

/** What the server sends on the live socket (apps/api/src/realtime/relay.ts). */
export type LiveMessage = {
  op?: string;
  topic?: string;
  event?: LiveEvent;
  notification?: NotificationResponse;
};

type NotificationListener = (notification: NotificationResponse) => void;

const notificationListeners = new Set<NotificationListener>();

/** Hears every new notification from any live socket; returns the unsubscribe function. */
export function onNotification(listener: NotificationListener): () => void {
  notificationListeners.add(listener);
  return () => {
    notificationListeners.delete(listener);
  };
}

/** Hands a `notification` message to the listeners. False for any other message. */
export function handleNotificationMessage(data: LiveMessage): boolean {
  if (data.op !== 'notification' || !data.notification) return false;
  for (const listener of notificationListeners) listener(data.notification);
  return true;
}

type PermissionsListener = () => void;

const permissionsListeners = new Set<PermissionsListener>();

/** Hears every `permissions_changed` from any live socket; returns the unsubscribe function. */
export function onPermissionsChanged(listener: PermissionsListener): () => void {
  permissionsListeners.add(listener);
  return () => {
    permissionsListeners.delete(listener);
  };
}

/** Tells the listeners about a `permissions_changed` message. False for any other message. */
export function handlePermissionsMessage(data: LiveMessage): boolean {
  if (data.op !== 'permissions_changed') return false;
  for (const listener of permissionsListeners) listener();
  return true;
}

type AccessListener = () => void;

const accessListeners = new Set<AccessListener>();

/** Hears every `access_changed` from any live socket; returns the unsubscribe function. */
export function onAccessChanged(listener: AccessListener): () => void {
  accessListeners.add(listener);
  return () => {
    accessListeners.delete(listener);
  };
}

/** Tells the listeners about an `access_changed` message. False for any other message. */
export function handleAccessMessage(data: LiveMessage): boolean {
  if (data.op !== 'access_changed') return false;
  for (const listener of accessListeners) listener();
  return true;
}

/** The next wait after `previous` (0 = first try). */
export function nextBackoff(previous: number): number {
  return previous === 0 ? RECONNECT_MIN_MS : Math.min(previous * 2, RECONNECT_MAX_MS);
}

export function liveUrl(origin: string = window.location.origin): string {
  return `${origin.replace(/^http/, 'ws')}/api/v1/live`;
}

/**
 * Keeps a socket subscribed to `topic` while the component is mounted. `onEvent(null)` means
 * "(re)connected: reload". With no topic (null) the socket subscribes to nothing and hears only
 * what the server sends a person on every socket (notifications, permission and access changes).
 * Returns the connection status for display.
 */
export function useLive(
  topic: string | null,
  onEvent: (event: LiveEvent | null) => void,
  onUnauthenticated: () => void = () => {},
): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  // Latest callbacks without reconnecting when they change.
  const handlers = useRef({ onEvent, onUnauthenticated });
  handlers.current = { onEvent, onUnauthenticated };

  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let backoff = 0;
    let disposed = false;

    const connect = () => {
      const ws = new WebSocket(liveUrl());
      socket = ws;
      ws.onopen = () => {
        backoff = 0;
        if (topic === null) {
          setStatus('live');
          handlers.current.onEvent(null);
          return;
        }
        ws.send(JSON.stringify({ op: 'subscribe', topic }));
      };
      ws.onmessage = (message) => {
        let data: LiveMessage;
        try {
          data = JSON.parse(String(message.data));
        } catch {
          return;
        }
        if (handleNotificationMessage(data)) return;
        if (handlePermissionsMessage(data)) return;
        if (handleAccessMessage(data)) return;
        if (data.op === 'subscribed' && data.topic === topic) {
          setStatus('live');
          handlers.current.onEvent(null);
        } else if (data.op === 'event' && data.topic === topic && data.event) {
          handlers.current.onEvent(data.event);
        }
      };
      ws.onclose = (close) => {
        socket = null;
        if (disposed) return;
        if (close.code === CLOSE_UNAUTHENTICATED) {
          setStatus('closed');
          handlers.current.onUnauthenticated();
          return;
        }
        setStatus('reconnecting');
        backoff = nextBackoff(backoff);
        timer = setTimeout(connect, backoff);
      };
    };

    setStatus('connecting');
    connect();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      socket?.close(1000, 'bye');
    };
  }, [topic]);

  return status;
}
