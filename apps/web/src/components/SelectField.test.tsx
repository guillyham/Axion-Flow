// @vitest-environment happy-dom
// SelectField: the searchable select that takes a native select's place everywhere (owner rule
// 2026-12-08). Its search, keyboard and placement are SearchPicker's (SearchPicker.test.tsx); here,
// what a form sees: the chosen choice's text, the value it gets back, groups and disabled.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { SelectField, type SelectChoice, type SelectChoiceGroup } from './SelectField.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

const sizes: SelectChoice[] = [
  { value: '25', label: '25 por página' },
  { value: '50', label: '50 por página' },
];

function show(props: Partial<Parameters<typeof SelectField>[0]> = {}) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <SelectField
        label="Por página"
        value="25"
        choices={sizes}
        onChange={() => undefined}
        {...props}
      />,
    ),
  );
}

const field = () => container.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
const optionNamed = (name: string) =>
  [...container.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === name,
  )!;

describe('SelectField', () => {
  test("shows the chosen choice's text in the field", () => {
    show();
    expect(field().textContent).toBe('25 por página');
  });

  test('gives back the value of the picked choice', () => {
    const onChange = vi.fn();
    show({ onChange });
    act(() => field().click());
    act(() => optionNamed('50 por página').click());
    expect(onChange).toHaveBeenCalledWith('50');
  });

  test('shows the placeholder when the value is none of the choices', () => {
    show({ value: '', placeholder: 'Escolha' });
    expect(field().textContent).toBe('Escolha');
  });

  test('lists choices in groups under their headings', () => {
    const groups: SelectChoiceGroup[] = [
      { heading: null, choices: [{ value: '', label: 'Projeto desta tarefa (Produto)' }] },
      { heading: 'Geral', choices: [{ value: 'manual', label: 'Manual do Usuário' }] },
    ];
    show({ choices: undefined, groups, value: '' });
    expect(field().textContent).toBe('Projeto desta tarefa (Produto)');
    act(() => field().click());
    const headings = [...container.querySelectorAll('.search-picker__heading')];
    expect(headings.map((heading) => heading.textContent)).toEqual(['Geral']);
  });

  test('a choice with a reason against it shows it, and cannot be picked by mouse or keyboard', () => {
    const onChange = vi.fn();
    const choices = [sizes[0]!, { ...sizes[1]!, disabledReason: 'só para administradores' }];
    show({ choices, onChange });
    act(() => field().click());
    const option = optionNamed('50 por páginasó para administradores');
    expect(option.getAttribute('aria-disabled')).toBe('true');

    act(() => option.click());
    const search = container.querySelector('.search-picker__search')!;
    for (const key of ['ArrowDown', 'Enter']) {
      act(() => {
        search.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    }

    expect(onChange).not.toHaveBeenCalled();
    expect(container.querySelector('[role="listbox"]')).not.toBeNull();
  });

  test('a disabled field does not open', () => {
    show({ disabled: true });
    act(() => field().click());
    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });
});

test('a field with a hint is described by it', () => {
  show({ describedBy: 'hint-id' });
  expect(field().getAttribute('aria-describedby')).toBe('hint-id');
});

test('a field the form found wrong is marked invalid', () => {
  show({ invalid: true });
  expect(field().getAttribute('aria-invalid')).toBe('true');
});
