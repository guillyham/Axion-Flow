// The numbers of the project pages: whole hours, Progresso, shares, page ranges and activity bars.
import {
  activityHeights,
  pageCount,
  pageRange,
  progressLevel,
  progressPercent,
  sharePercent,
  wholeHours,
} from './listNumbers.js';

test('wholeHours drops the minutes', () => {
  expect(wholeHours(1_172_376)).toBe(325);
});

describe('progressPercent', () => {
  test('is the time worked as a percent of the estimate, past 100 when it ran over', () => {
    expect(progressPercent(78 * 60, 60)).toBe(130);
    expect(progressPercent(30 * 60, 60)).toBe(50);
  });

  test('is nothing without an estimate', () => {
    expect(progressPercent(3600, null)).toBeNull();
  });
});

test('progressLevel turns amber past 60% and red past 100%', () => {
  expect(progressLevel(52)).toBe('on-track');
  expect(progressLevel(77)).toBe('near');
  expect(progressLevel(100)).toBe('near');
  expect(progressLevel(130)).toBe('over');
});

test('sharePercent rounds, and is 0 with nothing to share', () => {
  expect(sharePercent(40, 62)).toBe(65);
  expect(sharePercent(3, 0)).toBe(0);
});

describe('pageRange and pageCount', () => {
  test('the first page of many', () => {
    expect(pageRange(1, 24, 737)).toEqual({ first: 1, last: 24, total: 737 });
    expect(pageCount(24, 737)).toBe(31);
  });

  test('the last page stops at the total', () => {
    expect(pageRange(31, 24, 737)).toEqual({ first: 721, last: 737, total: 737 });
  });

  test('an empty list is one page with nothing on it', () => {
    expect(pageRange(1, 25, 0)).toEqual({ first: 0, last: 0, total: 0 });
    expect(pageCount(25, 0)).toBe(1);
  });
});

test('activityHeights measures each day against the busiest one', () => {
  expect(activityHeights([0, 1800, 3600])).toEqual([0, 0.5, 1]);
  expect(activityHeights([0, 0])).toEqual([0, 0]);
});
