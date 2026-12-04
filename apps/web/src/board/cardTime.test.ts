import { describe, expect, test } from 'vitest';
import { cardTimeBar, timeProgress } from './cardTime.js';

describe('timeProgress: the bar under a card', () => {
  test('is the share of the estimate worked', () => {
    expect(timeProgress({ workedSeconds: 3600, estimateSeconds: 4 * 3600 })).toEqual({
      share: 0.25,
      isOver: false,
    });
  });

  test('is full and over when the worked time passes the estimate', () => {
    expect(timeProgress({ workedSeconds: 5 * 3600, estimateSeconds: 4 * 3600 })).toEqual({
      share: 1,
      isOver: true,
    });
  });

  test('is empty without an estimate', () => {
    expect(timeProgress({ workedSeconds: 3600, estimateSeconds: null })).toEqual({
      share: 0,
      isOver: false,
    });
  });
});

describe('cardTimeBar: the time bar at the bottom of a card', () => {
  const hour = 3600;

  test('fills with the rounded percent of the estimate worked', () => {
    expect(cardTimeBar({ workedSeconds: 4 * hour + 600, estimateSeconds: 8 * hour })).toEqual({
      percent: 52,
      isOver: false,
    });
  });

  test('is empty but shown when nothing is worked yet', () => {
    expect(cardTimeBar({ workedSeconds: 0, estimateSeconds: 4 * hour })).toEqual({
      percent: 0,
      isOver: false,
    });
  });

  test('shows at least a sliver once any time is worked', () => {
    expect(cardTimeBar({ workedSeconds: 14, estimateSeconds: 4 * hour })).toEqual({
      percent: 1,
      isOver: false,
    });
  });

  test('is full, not over, when the work meets the estimate exactly', () => {
    expect(cardTimeBar({ workedSeconds: 4 * hour, estimateSeconds: 4 * hour })).toEqual({
      percent: 100,
      isOver: false,
    });
  });

  test('stays full and turns over once the work passes the estimate', () => {
    expect(cardTimeBar({ workedSeconds: 4 * hour + 38 * 60, estimateSeconds: 4 * hour })).toEqual({
      percent: 100,
      isOver: true,
    });
  });

  test('is not shown without an estimate', () => {
    expect(cardTimeBar({ workedSeconds: hour, estimateSeconds: null })).toBeNull();
  });

  test('is not shown for an ongoing task, whatever estimate it carries', () => {
    expect(
      cardTimeBar({ workedSeconds: hour, estimateSeconds: 4 * hour, isOngoing: true }),
    ).toBeNull();
  });

  test('is not shown for a zero estimate', () => {
    expect(cardTimeBar({ workedSeconds: hour, estimateSeconds: 0 })).toBeNull();
  });
});
