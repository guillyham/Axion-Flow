// @vitest-environment happy-dom
// Expandir draws the editor over almost the whole window, with a thin dimmed margin round it. With
// "Fechar janelas ao clicar fora" on, a click on that margin is Recolher, and the text stays.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import '../i18n/index.js';
import { ClosesOnOutsideClick } from '../components/closesOnOutsideClick.js';
import { RichTextEditor } from './RichTextEditor.js';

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

const panel = () => container.querySelector<HTMLElement>('.rich-text')!;
const isExpanded = () => panel().hasAttribute('data-expanded');

async function showExpanded(closesOnOutsideClick: boolean) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ClosesOnOutsideClick.Provider value={closesOnOutsideClick}>
          <RichTextEditor
            label="Descrição"
            placeholder=""
            value="<p>texto</p>"
            onChange={() => {}}
          />
        </ClosesOnOutsideClick.Provider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => container.querySelector<HTMLElement>('[aria-label^="Expandir"]')!.click());
  expect(isExpanded()).toBe(true);
}

/** The frame has no size here, so any point away from 0,0 is on the margin. */
const clickMargin = () =>
  act(async () => {
    const at = { bubbles: true, clientX: 5, clientY: 5 };
    panel().dispatchEvent(new PointerEvent('pointerdown', at));
    panel().dispatchEvent(new MouseEvent('click', at));
  });

test('a click on the margin collapses the expanded editor while the choice is on', async () => {
  await showExpanded(true);
  await clickMargin();
  expect(isExpanded()).toBe(false);
  expect(panel().textContent).toContain('texto');
});

test('it does nothing while the choice is off', async () => {
  await showExpanded(false);
  await clickMargin();
  expect(isExpanded()).toBe(true);
});
