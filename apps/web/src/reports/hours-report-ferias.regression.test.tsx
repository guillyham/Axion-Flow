// @vitest-environment happy-dom
// Regression (owner, 2026-12-10): Horas Úteis already left out the days of time off, but nothing
// said why a person's useful hours were lower. Under the name, next to Horas Úteis, the report
// now says how many workdays were Férias; a person without time off shows nothing more.
import type { HoursReport } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { HoursReportView } from './HoursReport.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function person(name: string, timeOffDays: number): HoursReport['people'][number] {
  return {
    id: name,
    name,
    seconds: 3600,
    photoUrl: null,
    usefulSeconds: 7200,
    timeOffDays,
    clients: [],
  };
}

function personHeading(people: HoursReport['people'], name: string): string {
  const report: HoursReport = {
    companyName: 'Agência Fluxo',
    timezone: 'America/Sao_Paulo',
    generatedAt: '2026-12-10T12:00:00.000Z',
    from: '2026-12-01',
    to: '2026-12-05',
    filterLabels: [],
    totalSeconds: 7200,
    clients: [],
    people,
  };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<HoursReportView report={report} onReview={() => {}} />));
  return container.querySelector(`table[aria-label="${name}"] small`)!.textContent ?? '';
}

test('a person with workdays of time off in the period reads Férias next to Horas Úteis', () => {
  const people = [person('Ana Souza', 3), person('Bruno Lima', 1)];

  expect(personHeading(people, 'Ana Souza')).toBe('Horas Úteis: 2h 00m 00s · Férias: 3 dias');
  act(() => root?.unmount());
  container.remove();
  expect(personHeading(people, 'Bruno Lima')).toBe('Horas Úteis: 2h 00m 00s · Férias: 1 dia');
});

test('a person without time off shows only Horas Úteis', () => {
  expect(personHeading([person('Ana Souza', 0)], 'Ana Souza')).toBe('Horas Úteis: 2h 00m 00s');
});
