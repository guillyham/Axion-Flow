// The filter sidebar's rules that live in the browser: the date windows (the server filters with
// the ranges they give, serverFilters.ts; the list filters are tested with the API,
// apps/api/src/routes/board-paging.test.ts), the "2 ativos" count and what the browser kept.
import { describe, expect, test } from 'vitest';
import {
  activeFieldCount,
  NO_FILTERS,
  withoutListFields,
  readStoredFilters,
  windowRange,
  type BoardFilters,
  type DateWindow,
} from './filters.js';

const now = new Date(2026, 10, 28, 15, 0);
test('fixed context fields cannot leave invisible restrictions on the results', () => {
  const old = { ...NO_FILTERS, assigneeIds: ['other'], typeIds: ['type'] };
  const context = withoutListFields(old, ['assigneeIds']);
  expect(context.assigneeIds).toEqual([]);
  expect(context.typeIds).toEqual(['type']);
  expect(old.assigneeIds).toEqual(['other']);
});
const day = (offset: number) => new Date(2026, 10, 28 + offset, 12, 0);

/** Whether the window keeps a date `offset` days from today (null: no date). */
function keeps(window: DateWindow, offset: number | null): boolean {
  const range = windowRange(window, now);
  if (range.none) return offset === null;
  if (offset === null) return false;
  const time = day(offset).getTime();
  if (range.from !== null && time < range.from.getTime()) return false;
  return range.until === null || time < range.until.getTime();
}

describe('windowRange: the dates a window keeps', () => {
  test('Entrega: atrasada, hoje, próximos 7 dias and sem data', () => {
    const offsets = [-2, 0, 5, 20, null];
    const kept = (window: DateWindow) => offsets.filter((offset) => keeps(window, offset));
    expect(kept('overdue')).toEqual([-2]);
    expect(kept('today')).toEqual([0]);
    expect(kept('next7')).toEqual([0, 5]);
    expect(kept('none')).toEqual([null]);
  });

  test('Criada em and Atualizada em look back', () => {
    const offsets = [0, -5, -20, -40];
    const kept = (window: DateWindow) => offsets.filter((offset) => keeps(window, offset));
    expect(kept('last7')).toEqual([0, -5]);
    expect(kept('last30')).toEqual([0, -5, -20]);
  });
});

describe('activeFieldCount: the "2 ativos" in the sidebar header', () => {
  test('counts the fields with a value, not the values', () => {
    expect(activeFieldCount(NO_FILTERS)).toBe(0);
    expect(
      activeFieldCount({ ...NO_FILTERS, assigneeIds: ['a', 'b'], dates: { due: 'today' } }),
    ).toBe(2);
  });
});

describe('readStoredFilters: what the browser kept from the last visit', () => {
  test('reads back what was stored', () => {
    const stored: BoardFilters = { ...NO_FILTERS, typeIds: ['dev'], dates: { start: 'today' } };
    expect(readStoredFilters(JSON.stringify(stored))).toEqual(stored);
  });

  test('starts clean from nothing, broken JSON or an unknown shape', () => {
    expect(readStoredFilters(null)).toEqual(NO_FILTERS);
    expect(readStoredFilters('{not json')).toEqual(NO_FILTERS);
    expect(readStoredFilters('{"typeIds":"dev","dates":{"due":"soon"}}')).toEqual(NO_FILTERS);
  });

  test('a value kept before Cliente and Tags filtered keeps its filters, with those two empty', () => {
    const before = { ...NO_FILTERS, typeIds: ['dev'] } as Record<string, unknown>;
    delete before.clientIds;
    delete before.tagIds;
    expect(readStoredFilters(JSON.stringify(before))).toEqual({ ...NO_FILTERS, typeIds: ['dev'] });
  });
});
