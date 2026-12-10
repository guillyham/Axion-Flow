// @vitest-environment happy-dom
// Owner, 2026-12-10: "we don't count what has passed as livre". While a sprint runs, its numbers
// count from today; the balance card says so under them, and says nothing before or after.
import type { SprintBalance as Balance } from '@rr/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { SprintBalance } from './SprintBalance.js';

const balance: Balance = {
  capacityMinutes: 1_440,
  assignedMinutes: 1_120,
  unassignedMinutes: 120,
  plannedMinutes: 0,
  apartMinutes: 0,
  freeMinutes: 200,
  byType: [],
  peopleApart: [],
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function render(node: React.ReactNode) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(node));
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

test('a running sprint says its numbers count from today', () => {
  const container = render(
    <SprintBalance balance={balance} sprint={{ countsFrom: '2026-12-10', endsOn: '2026-12-31' }} />,
  );
  expect(container.querySelector('.capacity-counting-note')?.textContent).toBe(
    'Contando de hoje, 10/12, até 31/12: os dias que já passaram não entram nas horas nem nas sobras.',
  );
});

test('a sprint not started or over says nothing about it', () => {
  const container = render(
    <SprintBalance balance={balance} sprint={{ countsFrom: null, endsOn: '2026-12-31' }} />,
  );
  expect(container.querySelector('.capacity-counting-note')).toBeNull();
});
