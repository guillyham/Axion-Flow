// @vitest-environment happy-dom
// Equipes › Capacidade with time off (owner, 2026-12-09): the cell names the férias in the period
// it counts, only "Férias 08/12 até 19/12" when they take the whole period, and the hours left
// with the dates when they take part of it. Without time off it reads as before. Time off that has
// not started yet keeps the free hours, with a "!" after them whose hint holds the dates, in the
// month it starts in; before that month the cell reads as without time off (owner, 2026-12-10).
import type { PersonCapacity } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { PersonCapacityBar } from './PersonCapacityBar.js';

const week: PersonCapacity = {
  period: 'week',
  sprintNames: [],
  startsOn: '2026-12-07',
  endsOn: '2026-12-13',
  hasWorkSchedule: true,
  capacityMinutes: 42 * 60 + 30,
  allocatedMinutes: 10 * 60,
  freeMinutes: 32 * 60 + 30,
  timeOff: [],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // Thursday 10/12/2026, in the middle of the week the fixture counts.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function show(capacity: PersonCapacity) {
  act(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <PersonCapacityBar userId="ana" userName="Ana Lima" capacity={capacity} />
      </QueryClientProvider>,
    ),
  );
  return {
    text: container.querySelector('.capacity-bar__text')?.textContent,
    label: container.querySelector('[role="img"]')?.getAttribute('aria-label'),
  };
}

test('without time off the cell shows the hours and what is free', () => {
  expect(show(week).text).toBe('10h / 42h30 · 32h30 livres');
});

// Owner, 2026-12-10: "we dont show 0h/0h there is no need".
test('time off for the whole week reads only its dates, without 0h / 0h', () => {
  const cell = show({
    ...week,
    capacityMinutes: 0,
    freeMinutes: -10 * 60,
    timeOff: [{ startsOn: '2026-12-08', endsOn: '2026-12-19' }],
  });

  expect(cell.text).toBe('Férias 08/12 até 19/12');
  expect(cell.label).toBe(
    'Capacidade de Ana Lima, Semana atual · 07/12/2026 — 13/12/2026: Férias 08/12 até 19/12',
  );
});

test('time off for part of the week keeps the hours left, with its dates', () => {
  const cell = show({
    ...week,
    capacityMinutes: 25 * 60 + 30,
    allocatedMinutes: 16 * 60,
    freeMinutes: 9 * 60 + 30,
    timeOff: [{ startsOn: '2026-12-10', endsOn: '2026-12-12' }],
  });

  expect(cell.text).toBe('16h / 25h30 · Férias 10/12 até 12/12');
  expect(cell.label).toContain('16h alocadas de 25h30');
});

test('a single day off reads as that day; several periods are listed in order', () => {
  expect(show({ ...week, timeOff: [{ startsOn: '2026-12-10', endsOn: '2026-12-10' }] }).text).toBe(
    '10h / 42h30 · Férias 10/12',
  );
  expect(
    show({
      ...week,
      timeOff: [
        { startsOn: '2026-12-07', endsOn: '2026-12-08' },
        { startsOn: '2026-12-11', endsOn: '2026-12-11' },
      ],
    }).text,
  ).toBe('10h / 42h30 · Férias 07/12 até 08/12, 11/12');
});

test('time off that has not started yet keeps the free hours, with a "!" holding its dates', () => {
  const cell = show({ ...week, timeOff: [{ startsOn: '2026-12-21', endsOn: '2027-01-04' }] });

  expect(container.querySelector('.capacity-bar__hours')?.textContent).toBe(
    '10h / 42h30 · 32h30 livres',
  );
  const marker = container.querySelector<HTMLButtonElement>('.capacity-bar__time-off-hint button')!;
  expect(marker.getAttribute('aria-label')).toBe('Férias marcadas');
  const hint = document.getElementById(marker.getAttribute('aria-describedby')!);
  expect(hint?.getAttribute('role')).toBe('tooltip');
  expect(hint?.textContent).toBe('Férias 21/12 até 04/01');
  // The bar's own description still names the time off.
  expect(cell.label).toContain('Férias 21/12 até 04/01');
});

test('the "!" opens its hint on focus and is a control of its own, not inside the cell button', () => {
  show({ ...week, timeOff: [{ startsOn: '2026-12-21', endsOn: '2027-01-04' }] });
  const hint = container.querySelector('.capacity-bar__time-off-hint')!;
  const marker = hint.querySelector('button')!;

  expect(marker.parentElement?.closest('button')).toBeNull();
  act(() => marker.focus());
  expect(hint.hasAttribute('data-open')).toBe(true);
  // The cell still opens the person's capacity, named by the bar.
  const open = container.querySelector('button[aria-haspopup="dialog"]')!;
  expect(open.textContent).not.toContain('Férias');
  expect(open.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('Ana Lima');
});

test('once one period has started, the dates are written beside the hours, with no "!"', () => {
  const cell = show({
    ...week,
    timeOff: [
      { startsOn: '2026-12-10', endsOn: '2026-12-11' },
      { startsOn: '2026-12-21', endsOn: '2027-01-04' },
    ],
  });

  expect(cell.text).toBe('10h / 42h30 · Férias 10/12 até 11/12, 21/12 até 04/01');
  expect(container.querySelector('.capacity-bar__time-off-hint')).toBeNull();
});

test('an overload ahead of time off still says the hours above, with the "!"', () => {
  show({
    ...week,
    allocatedMinutes: 45 * 60,
    freeMinutes: -2 * 60 - 30,
    timeOff: [{ startsOn: '2026-12-21', endsOn: '2027-01-04' }],
  });

  expect(container.querySelector('.capacity-bar__hours')?.textContent).toBe(
    '45h / 42h30 · 2h30 acima',
  );
  expect(container.querySelector('.capacity-bar__time-off-hint')).not.toBeNull();
});

test('time off starting in a later month leaves no "!" yet, and the bar still names it', () => {
  const cell = show({ ...week, timeOff: [{ startsOn: '2027-01-04', endsOn: '2027-01-15' }] });

  expect(cell.text).toBe('10h / 42h30 · 32h30 livres');
  expect(container.querySelector('.capacity-bar__time-off-hint')).toBeNull();
  expect(cell.label).toContain('Férias 04/01 até 15/01');
});
