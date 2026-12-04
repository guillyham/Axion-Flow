// @vitest-environment happy-dom
// Automações › Criar em outro quadro as a board admin uses it: the board's rules on the left, the
// guided builder of the open one on the right, where it goes today, the tasks and estimates it
// brings, Simular, and Salvar. Requests are mocked; nothing reaches the network.
import type {
  BoardAutomationResponse,
  BoardDetailResponse,
  BoardListItemResponse,
  TaskTypeResponse,
} from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../api.js';
import '../../i18n/index.js';
import { CrossBoardRules } from './CrossBoardRules.js';

vi.mock('../../api.js', () => ({
  api: {
    boardAutomations: vi.fn(),
    createBoardAutomation: vi.fn(),
    updateBoardAutomation: vi.fn(),
    setBoardAutomationEnabled: vi.fn(),
    deleteBoardAutomation: vi.fn(),
    previewBoardAutomation: vi.fn(),
    boards: vi.fn(),
  },
}));

const SPEC = '01JBOARD0000000000000SPEC0';
const SPRINT = '01JBOARD000000000000SPR161';
const SUPPORT = '01JBOARD00000000000SUPPRT0';
const DELIVERED = '01JSTAGE00000000000DELVRD0';
const PLANNING = '01JSTAGE00000000000PLANNG0';
const SPEC_TYPE = '01JTYPE0000000000000SPEC00';
const WEB_TYPE = '01JTYPE00000000000000WEB00';
const REVIEW_TYPE = '01JTYPE0000000000000REV000';

const stage = (id: string, name: string, position: string) =>
  ({ id, name, position, boardId: SPEC, timeBehaviour: 'counting' }) as never;

function boardWith(actions: string[]): BoardDetailResponse {
  return {
    id: SPEC,
    name: 'Especificação',
    stages: [stage(PLANNING, 'Em planejamento', 'a'), stage(DELIVERED, 'Entregue', 'b')],
    allowedBoardActions: actions,
  } as unknown as BoardDetailResponse;
}

const typeNamed = (id: string, name: string) =>
  ({ id, name, color: null, standardEffortMinutes: null, isHidden: false }) as TaskTypeResponse;
const types = [
  typeNamed(SPEC_TYPE, 'Especificação'),
  typeNamed(WEB_TYPE, 'Implementação Web'),
  typeNamed(REVIEW_TYPE, 'Revisar o código'),
];

const sprint161 = {
  id: SPRINT,
  name: 'Sprint 161',
  sprintStartsOn: '2026-12-01',
  sprintEndsOn: '2026-12-12',
};

const rows = [
  { typeId: WEB_TYPE, typeName: 'Implementação Web', role: 'created' as const },
  { typeId: REVIEW_TYPE, typeName: 'Revisar o código', role: 'followup' as const },
];

const specReady: BoardAutomationResponse = {
  id: '01JRULE0000000000000000001',
  boardId: SPEC,
  name: 'Especificação pronta → Sprint',
  isEnabled: true,
  triggerStageId: DELIVERED,
  taskTypeId: SPEC_TYPE,
  targetMode: 'current_sprint',
  targetNameStem: 'Sprint',
  targetBoardId: null,
  createdTypeId: WEB_TYPE,
  missingEstimatePolicy: 'create_and_warn',
  savedBy: { id: 'u1', name: 'Rafael' },
  targetToday: sprint161,
  rows,
  stats: {
    runsLast30Days: 12,
    missingEstimatesLast30Days: 2,
    problemsLast30Days: 0,
    lastProblem: null,
  },
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
};

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
const unsaved = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(api.boardAutomations).mockResolvedValue([specReady]);
  vi.mocked(api.boards).mockResolvedValue([
    { id: SPEC, name: 'Especificação' },
    { id: SPRINT, name: 'Sprint 161' },
    { id: '01JBOARD000000000000SPR150', name: 'Sprint 150' },
    { id: SUPPORT, name: 'Sustentação' },
  ] as BoardListItemResponse[]);
  vi.mocked(api.previewBoardAutomation).mockImplementation(async (_board, rule, taskNumber) => ({
    target:
      rule.targetMode === 'fixed_board'
        ? {
            ...sprint161,
            id: SUPPORT,
            name: 'Sustentação',
            sprintStartsOn: null,
            sprintEndsOn: null,
          }
        : sprint161,
    targetStageName: 'Backlog',
    rows: rows.map((row) => ({ ...row, estimateMinutes: null })),
    task:
      taskNumber === undefined
        ? null
        : {
            number: taskNumber,
            title: 'Cadastro de lembretes',
            conditionsMatch: true,
            wouldCreate: true,
            reason: null,
          },
  }));
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.resetAllMocks();
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function showScreen(actions = ['boards.manage_rules']) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <CrossBoardRules board={boardWith(actions)} types={types} onUnsavedChange={unsaved} />
      </QueryClientProvider>,
    );
  });
  await settle();
  await settle();
}

const builder = () =>
  container.querySelector<HTMLFormElement>('form[aria-label="Regra de criar em outro quadro"]')!;

/** The control whose accessible name (aria-label or text) is `name`. */
function control<Element extends HTMLElement>(selector: string, name: string): Element {
  const found = [...container.querySelectorAll<Element>(selector)].find(
    (element) =>
      element.getAttribute('aria-label') === name || element.textContent?.trim() === name,
  );
  if (!found) throw new Error(`No ${selector} named ${name}`);
  return found;
}

async function click(element: HTMLElement) {
  await act(async () => element.click());
  await settle();
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

/** A searchable picker's field (SearchPicker), named by its hidden label. */
function pickerField(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')].find(
    (field) => {
      const labelId = field.getAttribute('aria-labelledby')!.split(' ')[0]!;
      return document.getElementById(labelId)?.textContent === name;
    },
  );
  if (!found) throw new Error(`No picker named ${name}`);
  return found;
}

/** Opens the picker named `name` and reads its options, in order; `search` narrows them first. */
async function pickerOptions(name: string, search = ''): Promise<string[]> {
  await click(pickerField(name));
  const searchBox = document.querySelector<HTMLInputElement>('.search-picker__search')!;
  if (search !== '') await type(searchBox, search);
  return [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent!);
}

/** Opens the picker named `name` and picks the option `option`. */
async function pick(name: string, option: string) {
  await click(pickerField(name));
  const found = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (each) => each.textContent === option,
  );
  if (!found) throw new Error(`No option ${option} in ${name}`);
  await click(found);
}

test('opens the first rule: its card, where it goes today, and the tasks it brings', async () => {
  await showScreen();

  const card = control<HTMLElement>('article', 'Especificação pronta → Sprint');
  expect(card.getAttribute('aria-current')).toBe('true');
  expect(card.textContent).toContain(
    'Entrar em Entregue, tipo Especificação → criar Implementação Web na sprint atual',
  );
  expect(card.textContent).toContain('12 vezes em 30 dias · 2 sem estimativa');
  expect(builder().textContent).toContain('Sprint 161 · 01/12 a 12/12');
  const table = [...builder().querySelectorAll('tbody tr')].map((row) => row.textContent);
  expect(table).toEqual([
    '1Implementação Web criada agoraPlanejamento › Implementação Web',
    '2Revisar o código seguinte, da Sprint 161Planejamento › Revisar o código',
  ]);
  expect(builder().querySelector('[aria-label="Em resumo"] > p')!.textContent).toBe(
    'Quando uma tarefa do tipo Especificação entrar em Entregue, então criar uma Implementação Web com o mesmo título na sprint atual (hoje, Sprint 161), ligada à de origem, com as estimativas que a planning anotou no Planejamento da tarefa de origem.',
  );
  expect(builder().textContent).toContain('Roda com as permissões de Rafael');
  // The families of numbered boards, once each; this board itself is never a target.
  expect(await pickerOptions('Nome dos quadros')).toEqual(['Sprint']);
  expect(await pickerOptions('Quadro')).toEqual(['Sprint 161', 'Sprint 150', 'Sustentação']);
});

// Regression (owner report 2026-12-03): the stem read "Sprint …", its list had no search, and a
// new rule with only "Sprint" chosen said "Hoje: nenhum quadro com esse nome".
test('a new rule names its sprint boards in full and says where they go today, before a type', async () => {
  await showScreen();

  await click(control('button', 'Nova regra'));

  expect(pickerField('Nome dos quadros').textContent).toBe('Sprint');
  expect(api.previewBoardAutomation).toHaveBeenLastCalledWith(
    SPEC,
    expect.objectContaining({ targetNameStem: 'Sprint', createdTypeId: null }),
  );
  expect(builder().textContent).toContain('Hoje: ▦ Sprint 161 · 01/12 a 12/12');
  expect(builder().textContent).not.toContain('nenhum quadro com esse nome');
  expect(builder().textContent).toContain(
    'Escolha o quadro e o tipo para ver as tarefas que a regra cria.',
  );
});

// Regression (owner report 2026-12-03): the created type was a plain list of ~100 types.
test('the created type is chosen from a searchable list', async () => {
  await showScreen();

  await click(control('button', 'Nova regra'));

  expect(await pickerOptions('Tipo da tarefa criada', 'revis')).toEqual(['Revisar o código']);
});

test('saves a new rule to a fixed board as the server takes it', async () => {
  vi.mocked(api.createBoardAutomation).mockImplementation(async (_board, body) => ({
    ...specReady,
    ...body,
    id: '01JRULE0000000000000000002',
  }));
  await showScreen();

  await click(control('button', 'Nova regra'));
  await type(control<HTMLInputElement>('input', 'Nome da regra'), 'Bug confirmado → Sustentação');
  await choose(control('select', 'Coluna'), DELIVERED);
  await pick('Quadro', 'Sustentação');
  await pick('Tipo da tarefa criada', 'Revisar o código');
  expect(unsaved).toHaveBeenLastCalledWith(true);
  await click(control('button', 'Salvar'));

  expect(api.createBoardAutomation).toHaveBeenCalledWith(SPEC, {
    name: 'Bug confirmado → Sustentação',
    isEnabled: true,
    triggerStageId: DELIVERED,
    taskTypeId: null,
    targetMode: 'fixed_board',
    targetNameStem: null,
    targetBoardId: SUPPORT,
    createdTypeId: REVIEW_TYPE,
    missingEstimatePolicy: 'create_and_warn',
  });
  expect(unsaved).toHaveBeenLastCalledWith(false);
});

test('Salvar names what is still missing instead of saving', async () => {
  await showScreen();

  await click(control('button', 'Nova regra'));
  await type(control<HTMLInputElement>('input', 'Nome da regra'), 'Incompleta');
  await click(control('button', 'Salvar'));

  expect(api.createBoardAutomation).not.toHaveBeenCalled();
  expect(builder().querySelector('[role="alert"]')!.textContent).toBe(
    'Escolha a coluna do Quando.Escolha o tipo da tarefa criada.',
  );
});

test('Simular says what the saved rule would create for the task, and which follow-up lacks hours', async () => {
  await showScreen();

  const number = [...builder().querySelectorAll('label')].find(
    (label) => label.textContent === 'Testar com a tarefa',
  )!;
  await type(document.getElementById(number.htmlFor) as HTMLInputElement, '64000');
  await click(control('button', 'Simular'));

  expect(api.previewBoardAutomation).toHaveBeenLastCalledWith(
    SPEC,
    expect.objectContaining({ name: 'Especificação pronta → Sprint' }),
    64000,
    specReady.id,
  );
  const lines = [...builder().querySelectorAll('[aria-label="Resultado da simulação"] li')];
  expect(lines.map((line) => line.textContent)).toEqual([
    '✓As condições batem.',
    '✓Criaria “Cadastro de lembretes” em Sprint 161, coluna Backlog, sem estimativa: falta no Planejamento.',
    '✓Seguintes: Revisar o código sem estimativa: falta no Planejamento.',
  ]);
  expect(api.updateBoardAutomation).not.toHaveBeenCalled();
});

test('the card’s switch turns the rule off without saving the rest', async () => {
  vi.mocked(api.setBoardAutomationEnabled).mockResolvedValue({ ...specReady, isEnabled: false });
  await showScreen();

  await click(control('input', 'Ligar ou desligar Especificação pronta → Sprint'));

  expect(api.setBoardAutomationEnabled).toHaveBeenCalledWith(specReady.id, false);
  expect(api.updateBoardAutomation).not.toHaveBeenCalled();
});

test('someone who may not manage the board’s rules reads them, read-only', async () => {
  await showScreen([]);

  expect(container.textContent).not.toContain('+ Nova');
  expect(builder().textContent).toContain('Só quem administra o quadro muda estas regras.');
  expect(builder().querySelector('fieldset')!.disabled).toBe(true);
  expect(container.querySelector('button[type="submit"]')).toBeNull();
});
