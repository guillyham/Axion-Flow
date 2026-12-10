// @vitest-environment happy-dom
// The shared placeholders (owner request 2026-12-10): grey bars where data will be, hidden from
// screen readers, which hear one "Carregando…" from a busy part instead; never a bare
// "Carregando…" text on the screen.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import '../i18n/index.js';
import {
  LoadingPlaceholder,
  PlaceholderListRows,
  PlaceholderTableRows,
  PlaceholderText,
} from './LoadingPlaceholder.js';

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

const show = (content: ReactNode) => act(() => root.render(content));
const bars = () => container.querySelectorAll('.placeholder-bar');
/** Text a person sees: everything but what only screen readers hear. */
function visibleText(): string {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.visually-hidden').forEach((hidden) => hidden.remove());
  return copy.textContent ?? '';
}

test('a part still coming shows placeholder rows, busy, and says Carregando only to screen readers', () => {
  show(<LoadingPlaceholder rows={2} />);

  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(container.querySelectorAll('li[aria-hidden="true"]')).toHaveLength(2);
  expect(bars()).toHaveLength(4);
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Carregando…');
  expect(visibleText()).toBe('');
});

test('table rows put a bar in every column a person sees, none in a hidden one', () => {
  show(
    <table>
      <tbody>
        <PlaceholderTableRows
          rows={3}
          columns={[{ key: 'name' }, { key: 'due' }, { key: 'actions', isHidden: true }]}
        />
      </tbody>
    </table>,
  );

  const rows = container.querySelectorAll('tr');
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row.getAttribute('aria-hidden')).toBe('true');
    expect(row.querySelectorAll('td')).toHaveLength(3);
    expect(row.querySelectorAll('.placeholder-bar')).toHaveLength(2);
  }
});

test('table rows can take just how many columns there are', () => {
  show(
    <table>
      <tbody>
        <PlaceholderTableRows rows={1} columns={4} />
      </tbody>
    </table>,
  );

  expect(container.querySelectorAll('td .placeholder-bar')).toHaveLength(4);
});

test("list rows take the list's own row look", () => {
  show(
    <ul>
      <PlaceholderListRows rows={2} rowClassName="settings-row" />
    </ul>,
  );

  expect(container.querySelectorAll('li.placeholder-row.settings-row')).toHaveLength(2);
});

test('a text still coming is a bar on screen and Carregando to screen readers', () => {
  show(
    <h1>
      <PlaceholderText />
    </h1>,
  );

  expect(container.querySelector('h1 .placeholder-bar--inline')).not.toBeNull();
  expect(container.querySelector('h1')?.textContent).toBe('Carregando…');
  expect(visibleText()).toBe('');
});
