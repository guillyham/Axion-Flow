// A share heard live joins the person's cached tabs and glows; opening or closing it ends that.
import type { NotificationResponse } from '@rr/shared';
import { MAX_TASK_TABS } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import type { Me } from '../api.js';
import i18n from '../i18n/index.js';
import { sharedTabOf, sharedTabTitle, withLiveShare, withoutSharedTabs } from './sharedTabs.js';

const me = (taskTabs: number[], sharedTabs: Me['sharedTabs'] = []): Me =>
  ({ id: 'me', preferences: { taskTabs }, sharedTabs }) as unknown as Me;

const share = (number: number, note: string | null = 'Olha'): NotificationResponse => ({
  id: 'n1',
  kind: 'shared',
  task: { number, title: 'Contrato' },
  actor: { id: 'ana', name: 'Ana Admin' },
  commentId: null,
  automation: null,
  note,
  createdAt: '2026-12-09T12:00:00.000Z',
  readAt: null,
});

describe('withLiveShare', () => {
  it('adds the task at the end of the tabs and marks it shared, with who and the note', () => {
    const next = withLiveShare(me([1, 2]), share(64263));

    expect(next.preferences.taskTabs).toEqual([1, 2, 64263]);
    expect(sharedTabOf(next, 64263)).toEqual({
      taskNumber: 64263,
      sharedBy: { id: 'ana', name: 'Ana Admin' },
      note: 'Olha',
      sharedAt: '2026-12-09T12:00:00.000Z',
    });
  });

  it('a task already open keeps its place; a second share replaces the first one’s note', () => {
    const once = withLiveShare(me([64263, 2]), share(64263, 'primeira'));
    const twice = withLiveShare(once, share(64263, 'segunda'));

    expect(twice.preferences.taskTabs).toEqual([64263, 2]);
    expect(twice.sharedTabs).toHaveLength(1);
    expect(sharedTabOf(twice, 64263)?.note).toBe('segunda');
  });

  it('at the tab limit the leftmost tab that is not itself waiting to be opened goes', () => {
    const full = Array.from({ length: MAX_TASK_TABS }, (_, i) => i + 1);
    const waiting = withLiveShare(me(full), share(1));

    const next = withLiveShare(waiting, share(999));

    expect(next.preferences.taskTabs).toHaveLength(MAX_TASK_TABS);
    expect(next.preferences.taskTabs[0]).toBe(1);
    expect(next.preferences.taskTabs).not.toContain(2);
    expect(next.preferences.taskTabs.at(-1)).toBe(999);
  });
});

describe('withoutSharedTabs', () => {
  it('ends the glow of those tabs and keeps the tabs', () => {
    const shared = withLiveShare(me([1]), share(64263));

    const opened = withoutSharedTabs(shared, [64263]);

    expect(sharedTabOf(opened, 64263)).toBeNull();
    expect(opened.preferences.taskTabs).toEqual([1, 64263]);
  });
});

describe('sharedTabTitle', () => {
  it('says who shared the task, with the note when there is one', () => {
    const t = i18n.t.bind(i18n);
    const shared = sharedTabOf(withLiveShare(me([]), share(7, 'Dá uma olhada')), 7)!;
    const noNote = sharedTabOf(withLiveShare(me([]), share(7, null)), 7)!;

    expect(sharedTabTitle(t, shared)).toBe('Compartilhada por Ana Admin: “Dá uma olhada”');
    expect(sharedTabTitle(t, noNote)).toBe('Compartilhada por Ana Admin');
  });
});
