// @vitest-environment happy-dom
// Eu's Crescente / Decrescente button, right after Ordenar (owner request 2026-12-09): its name
// says which way the list runs, a click turns it around, and "Por prioridade" (the person's own
// order) has no other way to run.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import type { SortDirection } from '../lists/SortableHeader.js';
import { SortDirectionButton } from './SortDirectionButton.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function showButton(direction: SortDirection, isDisabled = false) {
  const picked: SortDirection[] = [];
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <SortDirectionButton
        direction={direction}
        isDisabled={isDisabled}
        onChange={(next) => picked.push(next)}
      />,
    ),
  );
  return { button: container.querySelector('button')!, picked };
}

test('ascending is named Crescente, and a click asks for descending', () => {
  const { button, picked } = showButton('asc');

  expect(button.getAttribute('aria-label')).toBe('Crescente');
  expect(button.querySelector('svg')).not.toBeNull();
  act(() => button.click());

  expect(picked).toEqual(['desc']);
});

test('descending is named Decrescente, and a click asks for ascending', () => {
  const { button, picked } = showButton('desc');

  expect(button.getAttribute('aria-label')).toBe('Decrescente');
  act(() => button.click());

  expect(picked).toEqual(['asc']);
});

test('while the order cannot be turned around the button is disabled and says why', () => {
  const { button } = showButton('asc', true);

  expect(button.disabled).toBe(true);
  expect(button.title).toBe('A prioridade segue a ordem que você definiu');
});
