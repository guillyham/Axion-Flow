// Evidence dates follow the company rather than the browser's local calendar day.
import { expect, test } from 'vitest';
import { askDay } from './askDay.js';
test('a UTC date near midnight is shown on the company day', () => {
  expect(askDay('2026-12-02T01:00:00.000Z', 'America/Sao_Paulo')).toBe('01/12/2026');
  expect(askDay('2026-12-02T01:00:00.000Z', 'UTC')).toBe('02/12/2026');
});
