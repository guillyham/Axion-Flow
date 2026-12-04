import type { NotificationResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  handleAccessMessage,
  handleNotificationMessage,
  handlePermissionsMessage,
  liveUrl,
  nextBackoff,
  onAccessChanged,
  onNotification,
  onPermissionsChanged,
} from './socket.js';

describe('live', () => {
  it('backs off 1 s, 2 s, 4 s, 8 s, then stays at 10 s', () => {
    const waits: number[] = [];
    let wait = 0;
    for (let i = 0; i < 6; i++) waits.push((wait = nextBackoff(wait)));
    expect(waits).toEqual([1000, 2000, 4000, 8000, 10000, 10000]);
  });

  it('uses the page origin with ws / wss', () => {
    expect(liveUrl('http://localhost:5173')).toBe('ws://localhost:5173/api/v1/live');
    expect(liveUrl('https://rr.example.com')).toBe('wss://rr.example.com/api/v1/live');
  });
});

describe('notifications on the live connection', () => {
  it('hands every new notification to each listener until it unsubscribes', () => {
    const heard: string[] = [];
    const unsubscribe = onNotification((notification) => heard.push(notification.id));
    const message = { op: 'notification', notification: { id: 'n1' } as NotificationResponse };

    expect(handleNotificationMessage(message)).toBe(true);
    unsubscribe();
    handleNotificationMessage({
      op: 'notification',
      notification: { id: 'n2' } as NotificationResponse,
    });

    expect(heard).toEqual(['n1']);
  });

  it('leaves other messages alone', () => {
    expect(handleNotificationMessage({ op: 'event', topic: 'board:1' })).toBe(false);
  });
});

describe('permission changes on the live connection', () => {
  it('tells each listener, until it unsubscribes, that permissions changed', () => {
    let heard = 0;
    const unsubscribe = onPermissionsChanged(() => heard++);

    expect(handlePermissionsMessage({ op: 'permissions_changed' })).toBe(true);
    unsubscribe();
    handlePermissionsMessage({ op: 'permissions_changed' });

    expect(heard).toBe(1);
  });

  it('leaves other messages alone', () => {
    expect(handlePermissionsMessage({ op: 'notification' })).toBe(false);
  });
});

describe('board access changes on the live connection', () => {
  it('tells each listener, until it unsubscribes, that the person may have gained or lost a board', () => {
    let heard = 0;
    const unsubscribe = onAccessChanged(() => heard++);

    expect(handleAccessMessage({ op: 'access_changed' })).toBe(true);
    unsubscribe();
    handleAccessMessage({ op: 'access_changed' });

    expect(heard).toBe(1);
  });

  it('leaves other messages alone', () => {
    expect(handleAccessMessage({ op: 'permissions_changed' })).toBe(false);
  });
});
