// @vitest-environment happy-dom
// The searchable select every select field of the app uses (owner rule 2026-12-08): a search box
// on top that ignores case and accents and also matches a group's name, the keyboard of a
// combobox, and a list that always opens below its field.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { SearchPicker } from './SearchPicker.js';
import type { PickerSection } from './pickerSections.js';

type Option = { id: string; name: string };

const projects: PickerSection<Option>[] = [
  {
    heading: 'Geral',
    options: [
      { id: 'manual', name: 'Manual do Usuário' },
      { id: 'ideas', name: 'Ideias e Sugestões' },
    ],
  },
  {
    heading: 'Informática Modelo LTDA',
    options: [{ id: 'g7', name: 'Customização' }],
  },
];

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function show({ onPick = () => undefined }: { onPick?: (id: string) => void } = {}) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <SearchPicker
        label="Projeto"
        sections={projects}
        chosenId="ideas"
        placeholder="Escolha um projeto"
        searchPlaceholder="Digite para procurar..."
        onPick={onPick}
      />,
    ),
  );
}

const field = () => container.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
const search = () => container.querySelector<HTMLInputElement>('input[role="combobox"]');
const popover = () => container.querySelector<HTMLElement>('.search-picker__popover');
const optionNames = () =>
  [...container.querySelectorAll('[role="option"]')].map((option) => option.textContent);
const headings = () =>
  [...container.querySelectorAll('.search-picker__heading')].map((heading) => heading.textContent);

function press(target: Element, key: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

function type(text: string) {
  const input = search()!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function openList() {
  act(() => field().click());
}

describe('SearchPicker search', () => {
  test('the field is named by its label, and so is its list', () => {
    show();
    expect(field().getAttribute('aria-label')).toBe('Projeto');
    openList();
    expect(container.querySelector('[role="listbox"]')?.getAttribute('aria-label')).toBe('Projeto');
  });

  test('typing ignores case and accents', () => {
    show();
    openList();
    type('USUARIO');
    expect(optionNames()).toEqual(['Manual do Usuário']);
    expect(headings()).toEqual(['Geral']);
  });

  test("typing a group's name lists all its options under its heading", () => {
    show();
    openList();
    type('informatica');
    expect(headings()).toEqual(['Informática Modelo LTDA']);
    expect(optionNames()).toEqual(['Customização']);
  });

  test('says "Nada encontrado." when nothing matches', () => {
    show();
    openList();
    type('zzz');
    expect(optionNames()).toEqual([]);
    expect(container.querySelector('.search-picker__empty')?.textContent).toBe('Nada encontrado.');
  });
});

describe('SearchPicker keyboard', () => {
  test('typing a letter on the closed field opens the list searching for it', () => {
    show();
    press(field(), 'm');
    expect(search()?.value).toBe('m');
    expect(optionNames()).toEqual(['Manual do Usuário', 'Customização']);
    expect(search()).toBe(document.activeElement);
  });

  test('ArrowDown opens the list on the chosen option, then arrows and Enter pick', () => {
    const onPick = vi.fn();
    show({ onPick });
    press(field(), 'ArrowDown');
    expect(container.querySelector('[data-highlighted]')?.textContent).toBe('Ideias e Sugestões');
    press(search()!, 'ArrowDown');
    press(search()!, 'Enter');
    expect(onPick).toHaveBeenCalledWith('g7');
    expect(popover()).toBeNull();
    expect(field()).toBe(document.activeElement);
  });

  test('Escape closes the list and gives the focus back to the field', () => {
    show();
    openList();
    press(search()!, 'Escape');
    expect(popover()).toBeNull();
    expect(field()).toBe(document.activeElement);
  });
});

describe('SearchPicker placement', () => {
  /** Puts the field near the bottom of the window and makes the list measure `listHeight`. */
  function fieldNearTheBottom(listHeight: number) {
    const top = window.innerHeight - 80;
    vi.spyOn(field(), 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 100, y: top, width: 300, height: 40 }),
    );
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('search-picker__popover') ? listHeight : 0;
    });
  }

  test('opens below the field near the bottom of the window, never over it', () => {
    show();
    fieldNearTheBottom(400);
    openList();
    const fieldBottom = window.innerHeight - 40;
    expect(parseFloat(popover()!.style.top)).toBeGreaterThanOrEqual(fieldBottom);
    expect(parseFloat(popover()!.style.maxHeight)).toBeLessThanOrEqual(
      window.innerHeight - fieldBottom,
    );
  });

  test('scrolls the field up first when too little room is left below it', () => {
    show();
    fieldNearTheBottom(400);
    const scrollIntoView = vi.fn();
    field().scrollIntoView = scrollIntoView;
    openList();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  });
});

test('only the options scroll: the list box keeps its search box in sight', () => {
  show();
  act(() => field().click());
  expect(popover()!.style.overflowY).toBe('hidden');
});
