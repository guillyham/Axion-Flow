// @vitest-environment happy-dom
// Equipes › Capacidade with time off (owner, 2026-12-09): the cell names the férias in the period
// it counts, "0h / 0h · Férias 08/12 até 19/12" when they take the whole period, and the hours left
// with the dates when they take part of it. Without time off it reads as before.
import type { PersonCapacity } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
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
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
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

test('time off for the whole week reads 0h / 0h with its dates', () => {
  const cell = show({
    ...week,
    capacityMinutes: 0,
    freeMinutes: -10 * 60,
    timeOff: [{ startsOn: '2026-12-08', endsOn: '2026-12-19' }],
  });

  expect(cell.text).toBe('0h / 0h · Férias 08/12 até 19/12');
  expect(cell.label).toContain('Férias 08/12 até 19/12');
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
  expect(show({ ...week, timeOff: [{ startsOn: '2026-12-11', endsOn: '2026-12-11' }] }).text).toBe(
    '10h / 42h30 · Férias 11/12',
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
