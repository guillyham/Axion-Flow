// Tabs someone shared with the person (Compartilhar, owner request 2026-12-09), as the web app
// keeps them in its `/auth/me` cache: the task among `preferences.taskTabs`, and its entry in
// `sharedTabs` while it still glows. The server put the task into the stored tabs when it was
// shared, so a share heard live is only merged into the cache. A save from a window that had not
// heard of it may have left it out since; useSharedTabs puts it back once.
import { MAX_TASK_TABS, type NotificationResponse, type SharedTabResponse } from '@rr/shared';
import type { TFunction } from 'i18next';
import type { Me } from '../api.js';

/** The tab's share while it still glows, or null. */
export function sharedTabOf(me: Me | undefined, taskNumber: number): SharedTabResponse | null {
  return me?.sharedTabs?.find((tab) => tab.taskNumber === taskNumber) ?? null;
}

/** The tasks whose shared tab still glows: a full tab strip drops other tabs first. */
export function waitingTabs(me: Me | undefined): Set<number> {
  return new Set((me?.sharedTabs ?? []).map((tab) => tab.taskNumber));
}

/**
 * The tabs with `taskNumber` at the end, unless open already. At `MAX_TASK_TABS` the leftmost tab
 * that is not itself waiting to be opened goes, as the server does.
 */
export function withSharedTab(
  tabs: readonly number[],
  taskNumber: number,
  waiting: ReadonlySet<number>,
): number[] {
  if (tabs.includes(taskNumber)) return [...tabs];
  const kept = [...tabs];
  while (kept.length >= MAX_TASK_TABS) {
    const ordinary = kept.findIndex((tab) => !waiting.has(tab));
    kept.splice(ordinary === -1 ? 0 : ordinary, 1);
  }
  return [...kept, taskNumber];
}

/** `me` with the task of a `shared` notification among the tabs, glowing with its note. */
export function withLiveShare(me: Me, notification: NotificationResponse): Me {
  const taskNumber = notification.task.number;
  const others = (me.sharedTabs ?? []).filter((tab) => tab.taskNumber !== taskNumber);
  const waiting = new Set(others.map((tab) => tab.taskNumber));
  const shared: SharedTabResponse = {
    taskNumber,
    sharedBy: notification.actor,
    note: notification.note,
    sharedAt: notification.createdAt,
  };
  return {
    ...me,
    preferences: {
      ...me.preferences,
      taskTabs: withSharedTab(me.preferences.taskTabs, taskNumber, waiting),
    },
    sharedTabs: [shared, ...others],
  };
}

/** `me` with those tabs no longer glowing; the tabs themselves stay. */
export function withoutSharedTabs(me: Me, taskNumbers: readonly number[]): Me {
  const sharedTabs = (me.sharedTabs ?? []).filter((tab) => !taskNumbers.includes(tab.taskNumber));
  return { ...me, sharedTabs };
}

/** The shared tab's tooltip: who shared it, and their note when there is one. */
export function sharedTabTitle(t: TFunction, shared: SharedTabResponse): string {
  const person = shared.sharedBy?.name ?? t('notifications.someone');
  return shared.note
    ? t('tabs.sharedWithNote', { person, note: shared.note })
    : t('tabs.shared', { person });
}
