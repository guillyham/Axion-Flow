// @vitest-environment happy-dom
// Regression: opening the first edit of an imported description in Registro froze the browser.
// Its before is the import's HTML and its after the editor's (`<li>x</li>` against
// `<li><p>x</p></li>`), so every line looked changed, and each such line drew two read-only
// editors. Both sides are now compared as the editor reads them, so only the real change shows,
// and a change of many lines draws a page of them at a time.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { DESCRIPTION_DIFF_PAGE_ROWS, DescriptionHistoryDiff } from './DescriptionHistoryDiff.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function showDiff(before: string, after: string) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <DescriptionHistoryDiff revision={{ before, after }} />
      </QueryClientProvider>,
    ),
  );
}

const changedRows = () => container.querySelectorAll('td[data-change="after"]').length;
const editors = () => container.querySelectorAll('[role="textbox"]').length;

test('an imported description’s first edit shows only the line that changed', () => {
  const items = Array.from({ length: 300 }, (_, index) => `item ${index}`);
  const imported = `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`;
  const edited = `<ul>${items
    .map((item) => `<li><p>${item === 'item 150' ? 'item 150 revisto' : item}</p></li>`)
    .join('')}</ul><p></p>`;

  showDiff(imported, edited);

  expect(changedRows()).toBe(1);
  expect(editors()).toBe(0);
});

test('a change of many lines draws one page of them, and Mostrar mais draws the next', () => {
  const lines = (word: string) =>
    Array.from({ length: 500 }, (_, index) => `<p>${word} ${index}</p>`).join('');

  showDiff(lines('antes'), lines('depois'));

  expect(changedRows()).toBe(DESCRIPTION_DIFF_PAGE_ROWS);
  const more = [...container.querySelectorAll('button')].find((button) =>
    button.textContent?.startsWith('Mostrar mais'),
  )!;
  act(() => more.click());
  expect(changedRows()).toBe(DESCRIPTION_DIFF_PAGE_ROWS * 2);
});
