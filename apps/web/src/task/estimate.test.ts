import { describe, expect, it } from 'vitest';
import { estimateChanges, formatEstimateInput, parseEstimate } from './estimate.js';

describe('parseEstimate', () => {
  it('reads hours and minutes as the field shows them', () => {
    expect(parseEstimate('1:30')).toBe(90);
    expect(parseEstimate('0:45')).toBe(45);
    expect(parseEstimate('12:05')).toBe(725);
  });

  it('reads a bare number as hours, and the task screen’s 1h30', () => {
    expect(parseEstimate('8')).toBe(480);
    expect(parseEstimate('1h30')).toBe(90);
  });

  it('reads an empty field as no estimate', () => {
    expect(parseEstimate('')).toBeNull();
    expect(parseEstimate('  ')).toBeNull();
  });

  it('reads digits typed without a colon the way the box masks them', () => {
    expect(parseEstimate('830')).toBe(510);
    expect(parseEstimate('0830')).toBe(510);
  });

  it('refuses zero, minutes past 59 and more than 999h59', () => {
    expect(parseEstimate('0:00')).toBe('invalid');
    expect(parseEstimate('1:75')).toBe('invalid');
    expect(parseEstimate('1000:00')).toBe('invalid');
  });

  it('ignores letters, as the box drops them', () => {
    expect(parseEstimate('logo')).toBeNull();
  });
});

describe('formatEstimateInput', () => {
  it('writes minutes as hours:minutes, and nothing for no estimate', () => {
    expect(formatEstimateInput(90)).toBe('1:30');
    expect(formatEstimateInput(480)).toBe('8:00');
    expect(formatEstimateInput(null)).toBe('');
  });
});

describe('estimateChanges', () => {
  it('sends the estimate and switches ongoing off', () => {
    expect(estimateChanges('2:00', false)).toEqual({ estimateMinutes: 120, isOngoing: false });
  });

  it('sends an ongoing task without its estimate, whatever was typed', () => {
    expect(estimateChanges('2:00', true)).toEqual({ estimateMinutes: null, isOngoing: true });
  });

  it('gives nothing to send while the estimate is not valid', () => {
    expect(estimateChanges('1:99', false)).toBeNull();
  });
});
