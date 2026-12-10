// @vitest-environment happy-dom
// Regression (owner, 2026-12-10): "férias has to count as time requirement met and inform
// 'Férias'". A day inside the person's time off showed "folga", like any day without a target,
// and the Ajustar registros header read hours logged on it as "além da meta". Each place that
// shows how the day stands now says "Férias", and nothing reads the day as missing or as overtime.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { DayRecords } from './DayRecords.js';
import { DaySummary } from './DaySummary.js';
import type { TimeDay } from './timeData.js';
import { WeekDay } from './WeekDay.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function show(screen: ReactNode): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(screen));
  return container;
}

function dayOff(offReason: TimeDay['offReason'], workedMinutes = 0): TimeDay {
  return {
    date: '2026-12-08',
    workedMinutes,
    expectedMinutes: 0,
    offReason,
    justification: null,
    entries: [],
  };
}

function weekDayNote(day: TimeDay): string {
  const screen = show(
    <WeekDay
      date={day.date}
      day={day}
      goal={day.expectedMinutes}
      biggestDay={510}
      isToday={false}
      isSelected={false}
      changes={['hours', 'justify']}
      onPick={() => {}}
      onAdjust={() => {}}
    />,
  );
  return screen.querySelector('.eu-day__note')!.textContent ?? '';
}

test('a day of the week inside the person’s time off says Férias under its bar', () => {
  expect(weekDayNote(dayOff('timeOff'))).toBe('Férias');
});

test('hours logged during time off stay as they are and still read Férias, not overtime', () => {
  const screen = show(
    <WeekDay
      date="2026-12-08"
      day={dayOff('timeOff', 90)}
      goal={0}
      biggestDay={510}
      isToday={false}
      isSelected={false}
      changes={['hours', 'justify']}
      onPick={() => {}}
      onAdjust={() => {}}
    />,
  );

  expect(screen.querySelector('.eu-day__hours')!.textContent).toBe('1h30');
  expect(screen.querySelector('.eu-day__note')!.textContent).toBe('Férias');
  expect(screen.querySelector('.eu-day__adjust')!.hasAttribute('data-under')).toBe(false);
});

test('a holiday keeps its own note: only time off says Férias', () => {
  expect(weekDayNote(dayOff('holiday'))).toBe('folga');
});

test('Registros do dia says the day was Férias', () => {
  const screen = show(
    <DayRecords
      date="2026-12-08"
      day={dayOff('timeOff', 30)}
      goal={0}
      changes={['hours']}
      onAdjust={() => {}}
    />,
  );

  expect(screen.querySelector('.eu-records__total')!.textContent).toBe('0h30 · Férias');
});

test('the Ajustar registros header says Férias in place of what is missing or beyond the goal', () => {
  const screen = show(<DaySummary counted={60} goal={0} offReason="timeOff" draft={{}} />);
  const line = screen.querySelector('.eu-summary__line')!.textContent ?? '';

  expect(screen.querySelector('.eu-summary__gap')!.textContent).toBe('Férias');
  expect(line).not.toContain('além da meta');
  expect(line).not.toContain('faltam');
  expect(line).not.toContain('de 0h00');
});

test('on a workday the header still says what is missing', () => {
  const screen = show(<DaySummary counted={475} goal={510} offReason={null} draft={{}} />);

  expect(screen.querySelector('.eu-summary__gap')!.textContent).toBe('faltam 0h35');
});
