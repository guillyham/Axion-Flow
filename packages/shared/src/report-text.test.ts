// Report durations and shares read the same everywhere they are shown.
import { expect, it } from 'vitest';
import { reportDuration, reportPercentage } from './report-text.js';

it('preserves seconds, signs, and percentage denominators', () => {
  expect(reportDuration(3 * 3600 + 4)).toBe('3h 00m 04s');
  expect(reportDuration(-3661)).toBe('-1h 01m 01s');
  expect(reportPercentage(5400, 14400)).toBe('37,50%');
  expect(reportPercentage(10, 0)).toBe('—');
});
