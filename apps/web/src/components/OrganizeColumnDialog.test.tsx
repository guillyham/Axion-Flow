// @vitest-environment happy-dom
// Organizar coluna (column ⋯): the dialog opens already listing the task types found on the
// column's cards after the board's saved order, so the person only drags them into place.
// Requests are mocked; nothing reaches the network.
import type { StageResponse, TaskResponse, TaskTypeResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import { saveOrganizeOrder } from '../board/organizeOrder.js';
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

function show(tasks: TaskResponse[]) {
  const onClose = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <OrganizeColumnDialog stage={stage} types={types} tasks={tasks} onClose={onClose} />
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

test('the saved order comes first, and keeps a type no card of this column has', () => {
  saveOrganizeOrder(BOARD, [spec.id, 'urgent', web.id]);

  show([task(bug.id), task(web.id)]);

  expect(entryNames()).toEqual([
    'Especificação',
    'Urgente',
    'Implementação Web',
    'Analisar e corrigir bug',
  ]);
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

test('Organizar applies the pre-filled order and saves it for the board', async () => {
  vi.mocked(api.organizeStage).mockResolvedValue({ moved: 2 });
  const { onClose } = show([task(bug.id), task(web.id)]);
  const submit = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Organizar',
  )!;

  await act(async () => submit.click());

  expect(api.organizeStage).toHaveBeenCalledWith(stage.id, {
    order: ['urgent', bug.id, web.id],
  });
  expect(JSON.parse(localStorage.getItem(`rr.organizeOrder.${BOARD}`)!)).toEqual([
    'urgent',
    bug.id,
    web.id,
  ]);
  expect(onClose).toHaveBeenCalled();
});
