// @vitest-environment happy-dom
// The chip picker of board Configurações › Acesso and Novo quadro (owner choice B3, 2026-12-03):
// only what is chosen shows, each chip with its ×, and "+ Equipe" while anything is left to add.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { ChipPicker, type Chip } from './ChipPicker.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function show({
  chips,
  options = [],
  onRemove = () => undefined,
  disabled = false,
}: {
  chips: Chip[];
  options?: { id: string; name: string }[];
  onRemove?: (id: string) => void;
  disabled?: boolean;
}) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <ChipPicker
        label="Pessoas no quadro"
        chips={chips}
        options={options}
        addLabel="Adicionar pessoa"
        addText="+ Pessoa"
        removeLabel={(chip) => `Tirar ${chip.name} do quadro`}
        emptyText="Só você, por enquanto."
        disabled={disabled}
        onAdd={() => undefined}
        onRemove={onRemove}
      />,
    ),
  );
}

const button = (name: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

describe('ChipPicker', () => {
  test('shows one chip per chosen person, named, with its note', () => {
    show({
      chips: [
        { id: 'ana', name: 'Ana Souza', note: 'Administrador', canRemove: false },
        { id: 'bruno', name: 'Bruno Lima', canRemove: true },
      ],
    });

    const chips = [...container.querySelectorAll('.chip-picker__chip')].map((li) => li.textContent);
    expect(chips).toEqual(['Ana SouzaAdministrador', 'Bruno Lima']);
    expect(container.querySelector('section')!.getAttribute('aria-label')).toBe(
      'Pessoas no quadro',
    );
  });

  test('a click on × takes that chip off', () => {
    const onRemove = vi.fn();
    show({ chips: [{ id: 'bruno', name: 'Bruno Lima', canRemove: true }], onRemove });

    act(() => button('Tirar Bruno Lima do quadro')!.click());

    expect(onRemove).toHaveBeenCalledWith('bruno');
  });

  test('a chip that has to stay has its × turned off, with the reason as its tooltip', () => {
    show({
      chips: [{ id: 'ana', name: 'Ana', canRemove: false, keepReason: 'Último administrador' }],
    });

    const remove = button('Tirar Ana do quadro')!;
    expect(remove.disabled).toBe(true);
    expect(remove.title).toBe('Último administrador');
  });

  test('while a change saves, every × is off', () => {
    show({ chips: [{ id: 'bruno', name: 'Bruno Lima', canRemove: true }], disabled: true });

    expect(button('Tirar Bruno Lima do quadro')!.disabled).toBe(true);
  });

  test('offers "+ Pessoa" only while someone is left to add, and says when no one is chosen', () => {
    show({ chips: [], options: [] });
    expect(button('Adicionar pessoa')).toBeNull();
    expect(container.textContent).toContain('Só você, por enquanto.');
    act(() => root!.unmount());
    container.remove();

    show({ chips: [], options: [{ id: 'carla', name: 'Carla Dias' }] });
    expect(button('Adicionar pessoa')!.textContent).toBe('+ Pessoa');
  });
});
