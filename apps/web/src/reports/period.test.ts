// Calendar presets retain inclusive dates across month/year boundaries.
import { expect, it } from 'vitest';
import { periodDates } from './period.js';

it('uses seven inclusive dates and complete previous calendar periods', () => {
  expect(periodDates('last7', '2026-12-01')).toEqual({ from: '2026-11-25', to: '2026-12-01' });
  expect(periodDates('lastMonth', '2026-01-02')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  expect(periodDates('lastWeek', '2026-12-01')).toEqual({ from: '2026-11-23', to: '2026-11-29' });
});
