// @vitest-environment happy-dom
// The dual list (two side-by-side lists, each with its search, and → ← between them), as
// Configurações › Equipes uses it for a team's people.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { DualList, type DualListItem } from './DualList.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

const outsidePeople: DualListItem[] = [
  { id: 'ana', label: 'Ana' },
  { id: 'joao', label: 'João' },
  { id: 'bia', label: 'Bia' },
];
const insidePeople: DualListItem[] = [{ id: 'caio', label: 'Caio', detail: 'Gestor' }];

function show(isBusy = false) {
  const onMoveIn = vi.fn();
  const onMoveOut = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <DualList
        outsideLabel="Fora da equipe"
        insideLabel="Na equipe"
        outside={outsidePeople}
        inside={insidePeople}
        moveInLabel="Pôr na equipe"
        moveOutLabel="Tirar da equipe"
        isBusy={isBusy}
        onMoveIn={onMoveIn}
        onMoveOut={onMoveOut}
      />,
    ),
  );
  return { onMoveIn, onMoveOut };
}

function list(name: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(`[role="listbox"][aria-label="${name}"]`);
  if (!found) throw new Error(`no list "${name}"`);
  return found;
}

function option(listName: string, name: string): HTMLElement {
  const found = [...list(listName).querySelectorAll<HTMLElement>('[role="option"]')].find(
    (candidate) => candidate.querySelector('.dual-list__label')?.textContent === name,
  );
  if (!found) throw new Error(`no option "${name}" in "${listName}"`);
  return found;
}

function optionNames(listName: string): string[] {
  return [...list(listName).querySelectorAll('[role="option"] .dual-list__label')].map(
    (label) => label.textContent ?? '',
  );
}

function button(name: string): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  if (!found) throw new Error(`no button "${name}"`);
  return found;
}

function type(input: HTMLInputElement, value: string) {
  // React listens to the native setter, not to assignments of `value`.
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const click = (element: HTMLElement, init: MouseEventInit = {}) =>
  act(() => element.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init })));

describe('DualList', () => {
  test('shows both lists by name, each sorted as given, with its own search box', () => {
    show();
    expect(optionNames('Fora da equipe')).toEqual(['Ana', 'João', 'Bia']);
    expect(optionNames('Na equipe')).toEqual(['Caio']);
    expect(container.querySelector('input[aria-label="Buscar em Fora da equipe"]')).not.toBeNull();
    expect(container.querySelector('input[aria-label="Buscar em Na equipe"]')).not.toBeNull();
    expect(option('Na equipe', 'Caio').textContent).toContain('Gestor');
  });

  test('the search finds people ignoring accents and capitals', () => {
    show();
    const search = container.querySelector<HTMLInputElement>(
      'input[aria-label="Buscar em Fora da equipe"]',
    )!;
    type(search, 'JOAO');
    expect(optionNames('Fora da equipe')).toEqual(['João']);
  });

  test('→ is off until something is chosen; then moves every chosen item in', () => {
    const { onMoveIn } = show();
    expect(button('Pôr na equipe').disabled).toBe(true);

    click(option('Fora da equipe', 'Ana'));
    click(option('Fora da equipe', 'Bia'));
    expect(option('Fora da equipe', 'Ana').getAttribute('aria-selected')).toBe('true');
    click(button('Pôr na equipe'));

    expect(onMoveIn).toHaveBeenCalledWith(['ana', 'bia']);
  });

  test('a second click on a chosen item un-chooses it', () => {
    const { onMoveIn } = show();
    click(option('Fora da equipe', 'Ana'));
    click(option('Fora da equipe', 'Ana'));
    expect(option('Fora da equipe', 'Ana').getAttribute('aria-selected')).toBe('false');
    expect(button('Pôr na equipe').disabled).toBe(true);
    expect(onMoveIn).not.toHaveBeenCalled();
  });

  test('← moves the chosen items out', () => {
    const { onMoveOut } = show();
    click(option('Na equipe', 'Caio'));
    click(button('Tirar da equipe'));
    expect(onMoveOut).toHaveBeenCalledWith(['caio']);
  });

  test('a double click moves that one item across', () => {
    const { onMoveIn, onMoveOut } = show();
    act(() =>
      option('Fora da equipe', 'João').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })),
    );
    act(() =>
      option('Na equipe', 'Caio').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })),
    );
    expect(onMoveIn).toHaveBeenCalledWith(['joao']);
    expect(onMoveOut).toHaveBeenCalledWith(['caio']);
  });

  test('Space chooses the focused item and Enter moves the chosen ones', () => {
    const { onMoveIn } = show();
    const ana = option('Fora da equipe', 'Ana');
    act(() => ana.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    expect(ana.getAttribute('aria-selected')).toBe('true');
    act(() => ana.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(onMoveIn).toHaveBeenCalledWith(['ana']);
  });

  test('while busy, nothing moves', () => {
    const { onMoveIn } = show(true);
    click(option('Fora da equipe', 'Ana'));
    expect(button('Pôr na equipe').disabled).toBe(true);
    act(() =>
      option('Fora da equipe', 'Ana').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })),
    );
    expect(onMoveIn).not.toHaveBeenCalled();
  });
});

describe('an empty side', () => {
  function showEmpty(emptyLabel?: string) {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        <DualList
          outsideLabel="Equipes da empresa"
          insideLabel="Veem o projeto"
          outside={[]}
          inside={[{ id: 'zeladores', label: 'Zeladores' }]}
          moveInLabel="Dar acesso"
          moveOutLabel="Tirar acesso"
          {...(emptyLabel === undefined ? {} : { emptyLabel })}
          onMoveIn={vi.fn()}
          onMoveOut={vi.fn()}
        />,
      ),
    );
  }

  test('says "Ninguém aqui." by default, for lists of people', () => {
    showEmpty();

    expect(container.textContent).toContain('Ninguém aqui.');
  });

  test('says what the caller gives, for lists of something else', () => {
    showEmpty('Nenhuma equipe aqui.');

    expect(container.textContent).toContain('Nenhuma equipe aqui.');
    expect(container.textContent).not.toContain('Ninguém aqui.');
  });
});
