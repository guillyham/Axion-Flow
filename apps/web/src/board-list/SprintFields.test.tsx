// @vitest-environment happy-dom
// The sprint box of Novo quadro and Configurações › Geral (owner request 2026-12-03): "Este
// quadro é um sprint" with a "?" that holds what a sprint needs, instead of a line of text under
// it, and Início and Fim on the same row.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import '../i18n/index.js';
import { SprintFields, type SprintDraft } from './SprintFields.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function show(value: SprintDraft) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<SprintFields value={value} onChange={() => undefined} />));
}

const hint = 'Informe o início e o fim para ativar o sprint.';

describe('SprintFields', () => {
  test('keeps what a sprint needs behind the "?", not as a line under the switch', () => {
    show({ isSprint: true, startsOn: '', endsOn: '' });
    expect(container.textContent).not.toContain(hint);

    const help = container.querySelector<HTMLButtonElement>('button[aria-label="Ajuda: Sprint"]')!;
    act(() => help.click());

    expect(container.querySelector('[role="note"]')!.textContent).toContain(hint);
  });

  test('puts the switch and the two days in one row', () => {
    show({ isSprint: true, startsOn: '', endsOn: '' });

    const row = container.querySelector('.board-sprint-fields__row')!;
    expect(row.querySelector('[role="switch"]')).not.toBeNull();
    expect(row.querySelectorAll('input[type="date"]')).toHaveLength(2);
  });
});
