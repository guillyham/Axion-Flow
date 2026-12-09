// The order a person keeps for Organizar coluna, and the copy an older version left in this browser.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DEFAULT_ORGANIZE_ORDER,
  existingEntries,
  loadOrganizeOrder,
  prefilledOrder,
  reorderOrganizeEntry,
} from './organizeOrder.js';

// No jsdom here: a Map stands in for the browser's localStorage.
beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('organize order', () => {
  test('a board with no saved order starts with the urgent tasks on top', () => {
    expect(loadOrganizeOrder('board-1')).toEqual(DEFAULT_ORGANIZE_ORDER);
  });

  test('an order this browser saved comes back for its board only', () => {
    localStorage.setItem('rr.organizeOrder.board-1', '["urgent","type-review","type-web"]');

    expect(loadOrganizeOrder('board-1')).toEqual(['urgent', 'type-review', 'type-web']);
    expect(loadOrganizeOrder('board-2')).toEqual(DEFAULT_ORGANIZE_ORDER);
  });

  test('something stored that is not an order is ignored', () => {
    localStorage.setItem('rr.organizeOrder.board-1', '{"not":"a list"}');

    expect(loadOrganizeOrder('board-1')).toEqual(DEFAULT_ORGANIZE_ORDER);
  });

  test('a dragged entry takes the place of the one it is dropped on', () => {
    const order = ['urgent', 'review', 'web', 'test'];

    expect(reorderOrganizeEntry(order, 'test', 'review')).toEqual([
      'urgent',
      'test',
      'review',
      'web',
    ]);
    expect(reorderOrganizeEntry(order, 'urgent', 'web')).toEqual([
      'review',
      'web',
      'urgent',
      'test',
    ]);
  });

  test('a drop on itself or on something not in the order changes nothing', () => {
    const order = ['urgent', 'review', 'web'];

    expect(reorderOrganizeEntry(order, 'web', 'web')).toEqual(order);
    expect(reorderOrganizeEntry(order, 'web', 'gone')).toEqual(order);
  });

  test('a type removed since the order was saved is left out', () => {
    expect(existingEntries(['urgent', 'gone', 'web'], new Set(['web']))).toEqual(['urgent', 'web']);
  });

  test('the dialog opens with the saved order, then the column types it lacks, top card first', () => {
    const order = prefilledOrder({
      saved: ['urgent', 'review'],
      typeIds: new Set(['review', 'web', 'test']),
      columnTypeIds: ['test', 'review', 'web', 'test'],
    });

    expect(order).toEqual(['urgent', 'review', 'test', 'web']);
  });

  test('a saved type with no task in this column stays, for the other columns of the board', () => {
    const order = prefilledOrder({
      saved: ['urgent', 'spec', 'web'],
      typeIds: new Set(['spec', 'web']),
      columnTypeIds: ['web'],
    });

    expect(order).toEqual(['urgent', 'spec', 'web']);
  });

  test('tasks with no type or a type that no longer exists add nothing', () => {
    const order = prefilledOrder({
      saved: ['urgent', 'gone'],
      typeIds: new Set(['web']),
      columnTypeIds: [null, 'deleted', 'web'],
    });

    expect(order).toEqual(['urgent', 'web']);
  });

  test('urgent taken out of the saved order stays out', () => {
    const order = prefilledOrder({
      saved: ['web'],
      typeIds: new Set(['web', 'test']),
      columnTypeIds: ['test'],
    });

    expect(order).toEqual(['web', 'test']);
  });
});
