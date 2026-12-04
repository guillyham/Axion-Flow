// @vitest-environment happy-dom
// The small calendar in a person's editor marks that person's days: their own holidays, their
// Férias e folgas, and, fainter, the company's holidays; the person's own day wins on a shared date.
import type { HolidayResponse, TimeOffResponse } from '@rr/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { PersonCalendar } from './PersonCalendar.js';

const holiday = (fields: Partial<HolidayResponse>): HolidayResponse => ({
  id: crypto.randomUUID(),
  userId: null,
  name: 'Feriado',
  holidayOn: '2026-12-25',
  isAnnual: false,
  ...fields,
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

async function show(holidays: HolidayResponse[], timeOff: TimeOffResponse[]) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  await act(async () =>
    createRoot(container).render(<PersonCalendar holidays={holidays} timeOff={timeOff} />),
  );
  return (day: number) =>
    [...container.querySelectorAll<HTMLElement>('.person-calendar__day')].find(
      (cell) => cell.textContent === String(day),
    )!;
}

test('marks the person’s holiday, their time off and the company’s holiday', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 3));

  const dayIn = await show(
    [
      holiday({ name: 'Natal', holidayOn: '2026-12-25' }),
      holiday({ name: 'Aniversário', holidayOn: '2026-12-10', userId: 'person' }),
      // On the same day as a company holiday, the person's own one is what shows.
      holiday({ name: 'Ponte', holidayOn: '2026-12-31', userId: 'person' }),
      holiday({ name: 'Réveillon', holidayOn: '2026-12-31' }),
    ],
    [{ id: 'period', startsOn: '2026-12-14', endsOn: '2026-12-16', note: 'Viagem' }],
  );

  expect(dayIn(25).dataset.kind).toBe('company');
  expect(dayIn(10).dataset.kind).toBe('personal');
  expect(dayIn(31).dataset.kind).toBe('personal');
  expect([14, 15, 16].map((day) => dayIn(day).dataset.kind)).toEqual([
    'time-off',
    'time-off',
    'time-off',
  ]);
  expect(dayIn(17).dataset.kind).toBeUndefined();
  expect(dayIn(15).getAttribute('title')).toBe('Férias ou folga: Viagem');
});
