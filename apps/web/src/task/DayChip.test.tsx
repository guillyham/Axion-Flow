// @vitest-environment happy-dom
// The task summary's Entrega and Início with no date show a calendar icon instead of "Sem
// entrega" / "Sem início" (owner, 2026-12-03); the button's name still says what it sets.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { DayChip } from './DayChip.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function showDay(iso: string | null, isReadOnly = false) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <DayChip
        iso={iso}
        field="Entrega desejada"
        emptyText="Sem entrega"
        pickerLabel="Escolher a entrega desejada"
        variant="big"
        isReadOnly={isReadOnly}
        onChange={() => undefined}
      />,
    ),
  );
}

const chip = () => container.querySelector<HTMLElement>('.day-chip__button')!;

test('an empty date shows a calendar icon, not "Sem entrega"', () => {
  showDay(null);

  expect(chip().textContent).toBe('');
  expect(chip().querySelector('.day-chip__calendar')).not.toBeNull();
  expect(chip().getAttribute('aria-label')).toBe('Entrega desejada: sem data. Definir');
});

test('an empty date someone may not edit shows the calendar icon too', () => {
  showDay(null, true);

  expect(chip().textContent).toBe('');
  expect(chip().querySelector('.day-chip__calendar')).not.toBeNull();
});

test('a set date shows the day and no calendar icon', () => {
  showDay('2026-12-07T12:00:00.000Z');

  expect(chip().textContent).toMatch(/^07\/12/);
  expect(chip().querySelector('.day-chip__calendar')).toBeNull();
});
