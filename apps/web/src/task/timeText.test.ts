import { describe, expect, it } from 'vitest';
import {
  formatAdjustment,
  formatWorked,
  estimateStanding,
  parseAdjustment,
  workedPercent,
  workedStanding,
} from './timeText.js';

describe('formatWorked', () => {
  it('writes the time worked as in Tempo trabalhado', () => {
    expect(formatWorked(250)).toBe('4h10');
    expect(formatWorked(0)).toBe('0h00');
  });

  it('writes a total below zero with one minus sign (Ajustar tempo previews a refused day)', () => {
    expect(formatWorked(-30)).toBe('−0h30');
    expect(formatWorked(-90)).toBe('−1h30');
  });
});

describe('workedStanding', () => {
  it('warns from 80% of the estimate on, and is over only past it', () => {
    expect(workedStanding(479, 600)).toBe('within');
    expect(workedStanding(480, 600)).toBe('near');
    expect(workedStanding(600, 600)).toBe('near');
    expect(workedStanding(601, 600)).toBe('over');
  });

  it('never warns without an estimate', () => {
    expect(workedStanding(600, null)).toBe('within');
  });
});

describe('workedPercent and estimateStanding', () => {
  it('measure the time worked against the estimate', () => {
    expect(workedPercent(250, 480)).toBe(52);
    expect(estimateStanding(250, 480)).toEqual({ kind: 'left', minutes: 230 });
  });

  it('stop at a full bar, and count the overrun, when the estimate is passed', () => {
    expect(workedPercent(600, 480)).toBe(100);
    expect(estimateStanding(600, 480)).toEqual({ kind: 'over', minutes: 120 });
  });

  it('have nothing to measure without an estimate', () => {
    expect(workedPercent(250, null)).toBe(0);
    expect(estimateStanding(250, null)).toBeNull();
  });
});

describe('formatAdjustment', () => {
  it('writes an adjustment with its sign, as in the history', () => {
    expect(formatAdjustment(30)).toBe('+0:30');
    expect(formatAdjustment(-15)).toBe('−0:15');
    expect(formatAdjustment(125)).toBe('+2:05');
  });
});

describe('parseAdjustment', () => {
  it('reads the hours and minutes typed in Ajustar tempo, with the chosen sign', () => {
    expect(parseAdjustment('+', '1', '30')).toBe(90);
    expect(parseAdjustment('-', '', '15')).toBe(-15);
  });

  it('is nothing until something is typed', () => {
    expect(parseAdjustment('+', '', '')).toBeNull();
    expect(parseAdjustment('+', '0', '0')).toBeNull();
  });

  it('refuses minutes past 59 and anything that is not a number', () => {
    expect(parseAdjustment('+', '1', '75')).toBeNull();
    expect(parseAdjustment('+', 'a', '')).toBeNull();
  });
});
