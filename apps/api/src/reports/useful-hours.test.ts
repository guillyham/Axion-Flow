// Capacity uses company-local schedules and stops at the generation instant.
import { defaultWorkSchedule } from '@rr/shared';
import { expect, it } from 'vitest';
import { usefulSeconds } from './useful-hours.js';

it('deducts company and personal holidays once, with annual recurrence', () => {
  const calendar = [
    { holidayOn: '2020-11-30', isAnnual: true },
    { holidayOn: '2026-12-01', isAnnual: false },
    { holidayOn: '2026-12-01', isAnnual: false },
  ];
  expect(
    usefulSeconds(
      '2026-11-30',
      '2026-12-02',
      'America/Sao_Paulo',
      new Date('2026-12-03T12:00:00Z'),
      [],
      [],
      calendar,
    ),
  ).toBe(8 * 3600);
});

it('counts elapsed work on the current day without lunch or future days', () => {
  const now = new Date('2026-11-30T16:30:00Z'); // Monday 13:30 in São Paulo.
  expect(usefulSeconds('2026-11-30', '2026-12-02', 'America/Sao_Paulo', now, [], [])).toBe(
    4.5 * 3600,
  );
});

it('uses the company day around UTC midnight and handles days without capacity', () => {
  const now = new Date('2026-12-01T01:00:00Z'); // Still Monday locally.
  expect(usefulSeconds('2026-11-30', '2026-12-01', 'America/Sao_Paulo', now, [], [])).toBe(
    8 * 3600,
  );
  expect(usefulSeconds('2026-11-28', '2026-11-29', 'America/Sao_Paulo', now, [], [])).toBe(0);
  expect(
    usefulSeconds(
      '2026-11-30',
      '2026-11-30',
      'America/Sao_Paulo',
      now,
      [],
      [{ startsOn: '2026-11-30', endsOn: '2026-11-30' }],
    ),
  ).toBe(0);
});

it('scales shift progress to the configured load', () => {
  const schedule = defaultWorkSchedule().map((day) => ({ ...day, workMinutes: 240 }));
  expect(
    usefulSeconds(
      '2026-11-30',
      '2026-11-30',
      'America/Sao_Paulo',
      new Date('2026-11-30T15:00:00Z'),
      schedule,
      [],
    ),
  ).toBe(2 * 3600);
});
