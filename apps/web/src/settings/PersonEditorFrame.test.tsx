// @vitest-environment happy-dom
// A cell of the Usuários table opens the person editor at its part (owner, 2026-12-09): the focus
// goes to that part's first control, and the editor scrolls there. Without one, the first field.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { PersonEditorFrame } from './PersonEditorFrame.js';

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
  vi.restoreAllMocks();
});

function open(openAt: string | undefined, side?: ReactNode) {
  act(() =>
    root.render(
      <PersonEditorFrame
        title="Editar Dora Mendes"
        avatarName="Dora Mendes"
        canSave={false}
        error={null}
        onSubmit={() => {}}
        onBack={() => {}}
        openAt={openAt}
        side={side}
      >
        <input aria-label="Nome" />
        <label data-person-section="email">
          <input aria-label="E-mail" />
        </label>
      </PersonEditorFrame>,
    ),
  );
}

const focusedLabel = () => document.activeElement?.getAttribute('aria-label');

test('without a part, the first field takes the focus', () => {
  open(undefined);

  expect(focusedLabel()).toBe('Nome');
});

test('opened at E-mail, the email field takes the focus and the editor scrolls to it', () => {
  const scrolled = vi.fn();
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
    this: HTMLElement,
  ) {
    scrolled(this.dataset.personSection);
  });

  open('email');

  expect(focusedLabel()).toBe('E-mail');
  expect(scrolled).toHaveBeenCalledWith('email');
});

test('a part outside the form, like Férias e folgas, gets the focus on its first button', () => {
  open(
    'timeOff',
    <div data-person-section="timeOff">
      <button type="button">Adicionar férias ou folga</button>
    </div>,
  );

  expect(document.activeElement?.textContent).toBe('Adicionar férias ou folga');
});
