// Which board cards show their type and tags as pills or as colour dots: a column's choice, with
// single cards as exceptions, and how this browser remembers the columns.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  isCardLabelsCollapsed,
  labelToggleScope,
  loadCollapsedLabelStages,
  MAX_COLLAPSED_LABEL_STAGES,
  NO_COLLAPSED_LABELS,
  saveCollapsedLabelStages,
  withCardLabelsToggled,
  withColumnLabelsToggled,
} from './columnLabels.js';

// No jsdom here: a Map stands in for the browser's localStorage.
let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

const click = { ctrlKey: false, metaKey: false };

describe('a column’s labels', () => {
  test('every card shows its pills until someone collapses them', () => {
    expect(isCardLabelsCollapsed(NO_COLLAPSED_LABELS, 'stage-1', 'task-1')).toBe(false);
  });

  test('a plain toggle collapses every card of the column and no other column', () => {
    const state = withColumnLabelsToggled(NO_COLLAPSED_LABELS, 'stage-1', 'task-1');

    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-1')).toBe(true);
    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-2')).toBe(true);
    expect(isCardLabelsCollapsed(state, 'stage-2', 'task-3')).toBe(false);
  });

  test('a second plain toggle expands the column again', () => {
    const collapsed = withColumnLabelsToggled(NO_COLLAPSED_LABELS, 'stage-1', 'task-1');

    const expanded = withColumnLabelsToggled(collapsed, 'stage-1', 'task-2');

    expect(isCardLabelsCollapsed(expanded, 'stage-1', 'task-1')).toBe(false);
    expect(isCardLabelsCollapsed(expanded, 'stage-1', 'task-2')).toBe(false);
  });
});

describe('one card as an exception', () => {
  test('a card toggled on its own changes alone', () => {
    const state = withCardLabelsToggled(NO_COLLAPSED_LABELS, 'stage-1', 'task-1');

    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-1')).toBe(true);
    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-2')).toBe(false);
  });

  test('a card expanded in a collapsed column stays expanded', () => {
    const collapsed = withColumnLabelsToggled(NO_COLLAPSED_LABELS, 'stage-1', 'task-1');

    const state = withCardLabelsToggled(collapsed, 'stage-1', 'task-2');

    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-1')).toBe(true);
    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-2')).toBe(false);
  });

  test('a card toggled twice on its own follows its column again', () => {
    const once = withCardLabelsToggled(NO_COLLAPSED_LABELS, 'stage-1', 'task-1');

    const twice = withCardLabelsToggled(once, 'stage-1', 'task-1');

    expect(twice.cardExceptions.size).toBe(0);
    expect(isCardLabelsCollapsed(twice, 'stage-1', 'task-1')).toBe(false);
  });

  test('a plain toggle on an exception gives the whole column the look the card changes to', () => {
    // task-1 alone shows dots; a plain click on it expands it, and with it the whole column.
    const exception = withCardLabelsToggled(NO_COLLAPSED_LABELS, 'stage-1', 'task-1');

    const state = withColumnLabelsToggled(exception, 'stage-1', 'task-1');

    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-1')).toBe(false);
    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-2')).toBe(false);
  });

  test('a plain toggle drops the exceptions of its column only', () => {
    const inColumnOne = withCardLabelsToggled(NO_COLLAPSED_LABELS, 'stage-1', 'task-1');
    const inBoth = withCardLabelsToggled(inColumnOne, 'stage-2', 'task-3');

    const state = withColumnLabelsToggled(inBoth, 'stage-1', 'task-2');

    expect(isCardLabelsCollapsed(state, 'stage-1', 'task-1')).toBe(true);
    expect(isCardLabelsCollapsed(state, 'stage-2', 'task-3')).toBe(true);
    expect(isCardLabelsCollapsed(state, 'stage-2', 'task-4')).toBe(false);
  });

  test('a card that moves to another column follows its new column', () => {
    const exception = withCardLabelsToggled(NO_COLLAPSED_LABELS, 'stage-1', 'task-1');

    expect(isCardLabelsCollapsed(exception, 'stage-2', 'task-1')).toBe(false);
  });
});

describe('which click acts on what', () => {
  test('a plain click acts on the column', () => {
    expect(labelToggleScope(click)).toBe('column');
  });

  test('Ctrl+click, or ⌘+click on a Mac, acts on the card alone', () => {
    expect(labelToggleScope({ ...click, ctrlKey: true })).toBe('card');
    expect(labelToggleScope({ ...click, metaKey: true })).toBe('card');
  });
});

describe('what this browser remembers', () => {
  test('no column is collapsed when nothing was saved', () => {
    expect(loadCollapsedLabelStages()).toEqual([]);
  });

  test('the collapsed columns come back after a reload', () => {
    saveCollapsedLabelStages(['stage-1', 'stage-2']);

    expect(loadCollapsedLabelStages()).toEqual(['stage-1', 'stage-2']);
  });

  test('a broken saved value reads as no collapsed column', () => {
    stored.set('rr.board.collapsedLabelStages', '{"not": "a list"');
    expect(loadCollapsedLabelStages()).toEqual([]);

    stored.set('rr.board.collapsedLabelStages', JSON.stringify(['stage-1', 7]));
    expect(loadCollapsedLabelStages()).toEqual([]);
  });

  test('only the most recently collapsed columns are kept', () => {
    const many = Array.from({ length: MAX_COLLAPSED_LABEL_STAGES + 5 }, (_, i) => `stage-${i}`);

    saveCollapsedLabelStages(many);

    expect(loadCollapsedLabelStages()).toEqual(many.slice(-MAX_COLLAPSED_LABEL_STAGES));
  });

  test('a browser that refuses storage still works for the visit', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });

    expect(() => saveCollapsedLabelStages(['stage-1'])).not.toThrow();
    expect(loadCollapsedLabelStages()).toEqual([]);
  });
});
