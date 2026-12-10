// @vitest-environment happy-dom
// Organizar coluna (column ⋯): the dialog opens already listing the task types found on the
// column's cards after the board's saved order, so the person only drags them into place, and
// its "Automático" switch keeps the column in that order as tasks enter it.
// Requests are mocked; nothing reaches the network.
import type { StageResponse, TaskResponse, TaskTypeResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { OrganizeColumnDialog } from './OrganizeColumnDialog.js';

vi.mock('../api.js', () => ({
  api: { organizeStage: vi.fn() },
}));

const BOARD = '01JBOARD00000000000000PAUS';
const stage = {
  id: '01JSTAGE00000000000PAUSADO',
  boardId: BOARD,
  name: 'Pausado',
  isOrganizedAutomatically: false,
} as StageResponse;

function type(id: string, name: string, isHidden = false): TaskTypeResponse {
  return {
    id,
    name,
    shortName: null,
    color: null,
    isChainable: true,
    isHidden,
    standardEffortMinutes: null,
    workKind: null,
  };
}

const bug = type('01JTYPE00000000000000000BUG', 'Analisar e corrigir bug');
const web = type('01JTYPE0000000000000000WEB', 'Implementação Web');
const mobile = type('01JTYPE000000000000000MOBILE', 'Correção de Bug Mobile');
const spec = type('01JTYPE00000000000000000SPEC', 'Especificação');
const types = new Map([bug, web, mobile, spec].map((each) => [each.id, each]));

/** The order an older version of the app kept in this browser. */
function saveInBrowser(order: string[]) {
  localStorage.setItem(`rr.organizeOrder.${BOARD}`, JSON.stringify(order));
}

function task(typeId: string | null): TaskResponse {
  return { typeId } as TaskResponse;
}

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.organizeStage).mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function show(
  tasks: TaskResponse[],
  { boardOrder = [], shown = stage }: { boardOrder?: string[]; shown?: StageResponse } = {},
) {
  const onClose = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <OrganizeColumnDialog
          stage={shown}
          boardOrder={boardOrder}
          types={types}
          tasks={tasks}
          onClose={onClose}
        />
      </QueryClientProvider>,
    ),
  );
  return { onClose };
}

function entryNames(): string[] {
  return [...container.querySelectorAll('.organize-entry__name')].map(
    (name) => name.textContent ?? '',
  );
}

test('a column with no saved order lists urgent, then the types of its cards from the top', () => {
  show([task(bug.id), task(null), task(web.id), task(bug.id), task(mobile.id)]);

  expect(entryNames()).toEqual([
    'Urgente',
    'Analisar e corrigir bug',
    'Implementação Web',
    'Correção de Bug Mobile',
  ]);
});

test('the order this browser kept comes first, and keeps a type no card of this column has', () => {
  saveInBrowser([spec.id, 'urgent', web.id]);

  show([task(bug.id), task(web.id)]);

  expect(entryNames()).toEqual([
    'Especificação',
    'Urgente',
    'Implementação Web',
    'Analisar e corrigir bug',
  ]);
});

test('the order saved on the server for the board comes first, before this browser’s old one', () => {
  saveInBrowser([spec.id, 'urgent']);

  show([task(bug.id)], { boardOrder: [web.id, 'urgent'] });

  expect(entryNames()).toEqual(['Implementação Web', 'Urgente', 'Analisar e corrigir bug']);
});

function automaticSwitch(): HTMLInputElement {
  return container.querySelector<HTMLInputElement>('input[role="switch"]')!;
}

function submitButton(): HTMLButtonElement {
  return [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Organizar',
  )!;
}

test('the header has the Automático switch, as the column has it now', () => {
  show([task(web.id)], { shown: { ...stage, isOrganizedAutomatically: true } });

  expect(automaticSwitch().checked).toBe(true);
  expect(automaticSwitch().closest('.modal__header')).not.toBeNull();
  expect(automaticSwitch().closest('label')?.textContent).toBe('Automático');
});

test('turned on, Organizar asks the column to keep the order as tasks enter it', async () => {
  vi.mocked(api.organizeStage).mockResolvedValue({ moved: 0 });
  show([task(web.id)]);

  act(() => automaticSwitch().click());
  await act(async () => submitButton().click());

  expect(api.organizeStage).toHaveBeenCalledWith(stage.id, {
    order: ['urgent', web.id],
    isOrganizedAutomatically: true,
  });
});

/** The (?) hints of the dialog: what each one is about, and what it explains. */
function hints(): { label: string | null; text: string }[] {
  return [...container.querySelectorAll('.help-tip')].map((hint) => ({
    label: hint.querySelector('button')!.getAttribute('aria-label'),
    text: hint.querySelector('[role="tooltip"]')!.textContent ?? '',
  }));
}

test('the explanations wait behind (?) hints, so the dialog shows only the order', () => {
  show([task(web.id)]);

  expect(hints()).toEqual([
    {
      label: 'Ajuda: Ordem da coluna',
      text: 'As tarefas da coluna ficam nesta ordem, de cima para baixo. Arraste os itens para mudar a ordem; dentro de cada grupo, a ordem atual se mantém.',
    },
    {
      label: 'Ajuda: Automático',
      text: 'Ligado, toda tarefa que entrar nesta coluna vai direto para o seu lugar na ordem.',
    },
    {
      label: 'Ajuda: Adicionar à ordem',
      text: 'Tarefas que não estão na lista vão para o fim. A ordem fica salva para todos, nas colunas deste quadro.',
    },
  ]);
  expect(container.querySelector('.modal__body > p.modal__text')).toBeNull();
});

test('each entry has a handle that drags it by pointer or keyboard', () => {
  show([task(web.id)]);

  const handles = [...container.querySelectorAll<HTMLElement>('.organize-entry__handle')];

  expect(handles.map((handle) => handle.getAttribute('aria-label'))).toEqual([
    'Arrastar Urgente',
    'Arrastar Implementação Web',
  ]);
  expect(container.querySelector('[aria-label^="Subir"]')).toBeNull();
});

test('Organizar applies the pre-filled order, which the server saves for the board', async () => {
  vi.mocked(api.organizeStage).mockResolvedValue({ moved: 2 });
  const { onClose } = show([task(bug.id), task(web.id)]);

  await act(async () => submitButton().click());

  expect(api.organizeStage).toHaveBeenCalledWith(stage.id, {
    order: ['urgent', bug.id, web.id],
    isOrganizedAutomatically: false,
  });
  expect(onClose).toHaveBeenCalled();
});
