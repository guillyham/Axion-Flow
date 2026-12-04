// The order a person keeps for Organizar coluna, and how this browser remembers it.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DEFAULT_ORGANIZE_ORDER,
  existingEntries,
  loadOrganizeOrder,
  moveOrganizeEntry,
  saveOrganizeOrder,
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

  test('a saved order comes back for its board only', () => {
    saveOrganizeOrder('board-1', ['urgent', 'type-review', 'type-web']);

    expect(loadOrganizeOrder('board-1')).toEqual(['urgent', 'type-review', 'type-web']);
    expect(loadOrganizeOrder('board-2')).toEqual(DEFAULT_ORGANIZE_ORDER);
  });

  test('something stored that is not an order is ignored', () => {
    localStorage.setItem('rr.organizeOrder.board-1', '{"not":"a list"}');

    expect(loadOrganizeOrder('board-1')).toEqual(DEFAULT_ORGANIZE_ORDER);
  });

  test('an entry moves up or down one place, and not past either end', () => {
    const order = ['urgent', 'review', 'web'];

    expect(moveOrganizeEntry(order, 2, -1)).toEqual(['urgent', 'web', 'review']);
    expect(moveOrganizeEntry(order, 0, 1)).toEqual(['review', 'urgent', 'web']);
    expect(moveOrganizeEntry(order, 0, -1)).toEqual(order);
  });

  test('a type removed since the order was saved is left out', () => {
    expect(existingEntries(['urgent', 'gone', 'web'], new Set(['web']))).toEqual(['urgent', 'web']);
  });
});
