import { describe, expect, test } from 'vitest';
import {
  formatHoursClock,
  formatMinutesAsHours,
  formatPaddedHours,
  formatShortHours,
  formatTimerClock,
} from './durationText.js';

describe('formatTimerClock: a running timer', () => {
  test('shows hours, minutes and seconds', () => {
    expect(formatTimerClock(14)).toBe('0:00:14');
    expect(formatTimerClock(6127)).toBe('1:42:07');
  });

  test('starts at 0:00:00 and drops fractions of a second', () => {
    expect(formatTimerClock(0)).toBe('0:00:00');
    expect(formatTimerClock(6127.9)).toBe('1:42:07');
  });
});

describe('formatShortHours: worked time and estimates on a card', () => {
  test('shows hours and two-digit minutes', () => {
    expect(formatShortHours(0)).toBe('0h00');
    expect(formatShortHours(48 * 60)).toBe('0h48');
    expect(formatShortHours(4 * 3600 + 10 * 60)).toBe('4h10');
  });

  test('leaves the minutes out of whole hours', () => {
    expect(formatShortHours(8 * 3600)).toBe('8h');
  });
});

describe('formatPaddedHours: hours with at least two digits each', () => {
  test('writes hours and minutes with two digits each', () => {
    expect(formatPaddedHours(0)).toBe('00h00');
    expect(formatPaddedHours(78 * 60)).toBe('01h18');
    expect(formatPaddedHours(192_382)).toBe('53h26');
    expect(formatPaddedHours(115 * 3600 + 26 * 60)).toBe('115h26');
  });

  test('never writes negative time', () => {
    expect(formatPaddedHours(-60)).toBe('00h00');
  });
});

describe('formatMinutesAsHours: the Eu screen’s Tempo', () => {
  test('writes minutes as hours and two-digit minutes', () => {
    expect(formatMinutesAsHours(292)).toBe('4h52');
    expect(formatMinutesAsHours(510)).toBe('8h30');
    expect(formatMinutesAsHours(0)).toBe('0h00');
    expect(formatMinutesAsHours(1570)).toBe('26h10');
  });
});

describe('formatHoursClock: the Eu task list and daily history', () => {
  test('writes hours, minutes and seconds', () => {
    expect(formatHoursClock(41)).toBe('0h00:41');
    expect(formatHoursClock(117_118)).toBe('32h31:58');
  });
});
