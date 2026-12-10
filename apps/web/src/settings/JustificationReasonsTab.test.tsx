// @vitest-environment happy-dom
// Configurações › Motivos de justificativa: the company's reasons in the order Justificar o dia
// offers them, added, renamed, archived and dragged into place. Requests are mocked.
import type { JustificationReasonResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../api.js';
import '../i18n/index.js';
import { JustificationReasonsTab } from './JustificationReasonsTab.js';

vi.mock('../api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.js')>()),
  api: {
    allJustificationReasons: vi.fn(),
    createJustificationReason: vi.fn(),
    updateJustificationReason: vi.fn(),
    setJustificationReasonOrder: vi.fn(),
  },
}));

function reason(
  id: string,
  name: string,
  position: number,
  isArchived = false,
): JustificationReasonResponse {
  const at = '2026-12-10T12:00:00.000Z';
  return { id, name, position, isArchived, createdAt: at, updatedAt: at };
}
const consulta = reason('r1', 'Consulta médica', 1);
const externo = reason('r2', 'Atendimento externo', 2);
const greve = reason('r3', 'Greve', 3, true);

const ROW_HEIGHT = 40;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(api.allJustificationReasons).mockResolvedValue([consulta, externo, greve]);
  // happy-dom lays nothing out; the drag needs each row's place in the list.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const row = this.closest('li');
    const index = row ? [...row.parentElement!.children].indexOf(row) : 0;
    return new DOMRect(0, index * ROW_HEIGHT, 300, ROW_HEIGHT);
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

/** Lets an answer arrive and reach the screen: TanStack Query tells it a tick later. */
async function settle() {
  for (let round = 0; round < 3; round += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

async function show() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <JustificationReasonsTab />
      </QueryClientProvider>,
    ),
  );
  await settle();
}

const names = () =>
  [...container.querySelectorAll('.settings-row__name')].map((name) => name.textContent);
const button = (label: string) =>
  [...container.querySelectorAll('button')].find(
    (each) => each.getAttribute('aria-label') === label || each.textContent === label,
  )!;
const alertText = () => container.querySelector('[role="alert"]')?.textContent;

async function click(label: string) {
  await act(async () => button(label).click());
  await settle();
}

async function type(label: string, text: string) {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Picks the reason up with the keyboard, moves it `arrow` once and drops it. */
async function dragByKeyboard(name: string, arrow: 'ArrowUp' | 'ArrowDown') {
  const handle = button(`Arrastar ${name}`);
  act(() => handle.focus());
  for (const code of ['Space', arrow, 'Space']) {
    await act(async () => {
      const event = new KeyboardEvent('keydown', { code, key: code, bubbles: true });
      (document.activeElement ?? handle).dispatchEvent(event);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  await settle();
}

test('lists the active reasons in their order, and the archived ones only when asked', async () => {
  await show();
  expect(names()).toEqual(['Consulta médica', 'Atendimento externo']);

  await act(async () =>
    container.querySelector<HTMLInputElement>('.settings-list__archived input')!.click(),
  );

  expect(names()).toEqual(['Consulta médica', 'Atendimento externo', 'Greve']);
  // An archived reason has no place in the order, so nothing to drag.
  expect(button('Arrastar Greve')).toBeUndefined();
});

test('an empty list says what Justificar o dia does meanwhile', async () => {
  vi.mocked(api.allJustificationReasons).mockResolvedValue([]);
  await show();

  expect(container.querySelector('.settings-list__empty')!.textContent).toBe(
    'Nenhum motivo ainda. Sem motivos, a justificativa do dia é só o texto dos detalhes.',
  );
});

test('a list that cannot be read says so', async () => {
  vi.mocked(api.allJustificationReasons).mockRejectedValue(new Error('offline'));
  await show();

  expect(alertText()).toBeTruthy();
});

test('Adicionar motivo creates one by its name', async () => {
  vi.mocked(api.createJustificationReason).mockResolvedValue(reason('r4', 'Treinamento', 3));
  await show();

  await click('Adicionar motivo');
  await type('Nome do novo motivo', '  Treinamento ');
  await click('Salvar');

  expect(vi.mocked(api.createJustificationReason).mock.calls[0]![0]).toEqual({
    name: 'Treinamento',
  });
});

test('“Outro” cannot be saved, and the form says why', async () => {
  await show();

  await click('Adicionar motivo');
  await type('Nome do novo motivo', 'outro');

  expect(button('Salvar').disabled).toBe(true);
  expect(container.querySelector('form')!.textContent).toContain(
    '“Outro” já aparece sozinho no fim da lista.',
  );
});

test('a name already in the list is refused in plain words', async () => {
  vi.mocked(api.createJustificationReason).mockRejectedValue(new ApiError(409, 'conflict', 'x'));
  await show();

  await click('Adicionar motivo');
  await type('Nome do novo motivo', 'Greve');
  await click('Salvar');

  expect(alertText()).toBe('Já existe um item com esse nome.');
});

test('renaming and archiving send only that change', async () => {
  vi.mocked(api.updateJustificationReason).mockResolvedValue(consulta);
  await show();

  await click('Editar Consulta médica');
  await type('Nome de Consulta médica', 'Consulta');
  await click('Salvar Consulta médica');
  await click('Arquivar Atendimento externo');

  expect(vi.mocked(api.updateJustificationReason).mock.calls).toEqual([
    ['r1', { name: 'Consulta' }],
    ['r2', { isArchived: true }],
  ]);
});

test('dragging a reason saves the whole new order, shown at once', async () => {
  vi.mocked(api.setJustificationReasonOrder).mockReturnValue(new Promise(() => {}));
  await show();

  await dragByKeyboard('Atendimento externo', 'ArrowUp');

  expect(vi.mocked(api.setJustificationReasonOrder).mock.calls[0]![0]).toEqual({
    reasonIds: ['r2', 'r1'],
  });
  expect(names()).toEqual(['Atendimento externo', 'Consulta médica']);
});

// Regression (permission reach, Task 9 review): the second of two quick drags was dropped in
// silence, since the first one was still being saved.
test('a second drag while the first is being saved is saved after it, not lost', async () => {
  const folga = reason('r4', 'Folga', 3);
  vi.mocked(api.allJustificationReasons).mockResolvedValue([consulta, externo, folga]);
  let finishFirst = () => {};
  vi.mocked(api.setJustificationReasonOrder).mockImplementationOnce(
    () => new Promise((resolve) => (finishFirst = () => resolve([] as never))),
  );
  vi.mocked(api.setJustificationReasonOrder).mockResolvedValueOnce([] as never);
  await show();

  await dragByKeyboard('Folga', 'ArrowUp');
  await dragByKeyboard('Folga', 'ArrowUp');
  const readsBefore = vi.mocked(api.allJustificationReasons).mock.calls.length;

  expect(names()).toEqual(['Folga', 'Consulta médica', 'Atendimento externo']);
  expect(api.setJustificationReasonOrder).toHaveBeenCalledTimes(1);

  finishFirst();
  await settle();
  expect(vi.mocked(api.setJustificationReasonOrder).mock.calls.map(([body]) => body)).toEqual([
    { reasonIds: ['r1', 'r4', 'r2'] },
    { reasonIds: ['r4', 'r1', 'r2'] },
  ]);
  // Read again once, after the last: a read between the two would bring the older order back.
  expect(vi.mocked(api.allJustificationReasons).mock.calls.length).toBe(readsBefore + 1);
});

test('an order refused because the list changed puts the rows back and says so', async () => {
  vi.mocked(api.setJustificationReasonOrder).mockRejectedValue(new ApiError(409, 'conflict', 'x'));
  await show();

  await dragByKeyboard('Atendimento externo', 'ArrowUp');

  expect(names()).toEqual(['Consulta médica', 'Atendimento externo']);
  expect(alertText()).toBe(
    'A lista mudou enquanto você a ordenava. Confira como ela está agora e arraste de novo.',
  );
});
