// @vitest-environment happy-dom
// The on/off switch that replaced settings-style checkboxes (owner request 2026-12-03): a real
// checkbox announced as a switch, named by its text, toggled by a click anywhere on it or by Space.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { Toggle } from './Toggle.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function show(element: React.ReactElement) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(element));
  return container.querySelector<HTMLInputElement>('input')!;
}

function ShowLocked({ onChange }: { onChange: (isOn: boolean) => void }) {
  const [isOn, setIsOn] = useState(false);
  return (
    <Toggle
      checked={isOn}
      onChange={(next) => {
        setIsOn(next);
        onChange(next);
      }}
    >
      Mostrar bloqueados
    </Toggle>
  );
}

describe('Toggle', () => {
  test('is a checkbox announced as a switch and named by its text', () => {
    const input = show(<ShowLocked onChange={() => undefined} />);

    expect(input.type).toBe('checkbox');
    expect(input.getAttribute('role')).toBe('switch');
    expect(input.closest('label')!.textContent).toBe('Mostrar bloqueados');
    expect(input.checked).toBe(false);
  });

  test('a click on its text turns it on and off', () => {
    const onChange = vi.fn();
    const input = show(<ShowLocked onChange={onChange} />);
    const text = container.querySelector<HTMLElement>('.toggle__text')!;

    act(() => text.click());
    expect(input.checked).toBe(true);
    act(() => text.click());

    expect(input.checked).toBe(false);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  test('takes an accessible name when it shows no text of its own', () => {
    const input = show(
      <Toggle checked ariaLabel="Edu pode editar a tarefa" onChange={() => undefined} />,
    );

    expect(input.getAttribute('aria-label')).toBe('Edu pode editar a tarefa');
    expect(container.querySelector('.toggle__text')).toBeNull();
  });

  test('does nothing while disabled', () => {
    const onChange = vi.fn();
    const input = show(
      <Toggle checked={false} disabled onChange={onChange}>
        Ativa
      </Toggle>,
    );

    act(() => input.click());

    expect(input.disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });
});
