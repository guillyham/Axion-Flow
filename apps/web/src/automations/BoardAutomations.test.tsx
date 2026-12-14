// @vitest-environment happy-dom
// Configurações do quadro › Automações as an admin uses it, in the Eu › Automações look (owner
// request 2026-12-03): the rules as cards on the left, the editor of the open one on the right.
// Requests are mocked; nothing reaches the network.
import type {
  ChainRuleResponse,
  ColumnRuleResponse,
  StageResponse,
  TaskTypeResponse,
} from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { ChainRulesEditor } from './ChainRulesEditor.js';
import { ColumnRulesEditor } from './ColumnRulesEditor.js';

vi.mock('../api.js', () => ({
  api: {
    putChainRules: vi.fn(),
    columnRules: vi.fn(),
    createColumnRule: vi.fn(),
    updateColumnRule: vi.fn(),
    deleteColumnRule: vi.fn(),
  },
}));

const BOARD = '01JBOARD000000000000000001';

function taskType(id: string, name: string): TaskTypeResponse {
  return {
    id,
    name,
    shortName: null,
    color: null,
    isChainable: true,
    isHidden: false,
    standardEffortMinutes: null,
    workKind: null,
  };
}
const types = [
  taskType('t-web', 'Implementação Web'),
  taskType('t-review', 'Revisar o código'),
  taskType('t-test', 'Testar funcionalidade'),
  taskType('t-bug', 'Bug'),
];

const webRule: ChainRuleResponse = {
  triggerTypeId: 't-web',
  triggerTypeName: 'Implementação Web',
  followups: [
    {
      typeId: 't-review',
      typeName: 'Revisar o código',
      shortName: null,
      workKind: null,
      maxDurationMinutes: 120,
    },
    {
      typeId: 't-test',
      typeName: 'Testar funcionalidade',
      shortName: null,
      workKind: null,
      maxDurationMinutes: null,
    },
  ],
};
const bugRule: ChainRuleResponse = {
  triggerTypeId: 't-bug',
  triggerTypeName: 'Bug',
  followups: [
    {
      typeId: 't-test',
      typeName: 'Testar funcionalidade',
      shortName: null,
      workKind: null,
      maxDurationMinutes: 60,
    },
  ],
};

function stage(id: string, name: string): StageResponse {
  return {
    id,
    boardId: BOARD,
    name,
    position: id,
    timeBehaviour: 'done',
    isFixed: false,
    isAborted: false,
    isOrganizedAutomatically: false,
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
  };
}
const board = { id: BOARD, stages: [stage('s-done', 'Entregue')] };
const sqlRule: ColumnRuleResponse = {
  id: 'c1',
  stageId: 's-done',
  stageName: 'Entregue',
  requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
  taskTypes: null,
};

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

async function show(screen: ReactNode) {
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{screen}</QueryClientProvider>);
  });
  await settle();
}

/** The control whose accessible name (aria-label or text) is `name`. */
function control<Element extends HTMLElement>(selector: string, name: string): Element {
  const found = [...container.querySelectorAll<Element>(selector)].find(
    (element) =>
      element.getAttribute('aria-label') === name || element.textContent?.trim() === name,
  );
  if (!found) throw new Error(`No ${selector} named ${name}`);
  return found;
}

const editor = () => container.querySelector<HTMLFormElement>('form')!;
const summary = () => editor().querySelector('[aria-label="Em resumo"] > p')!.textContent;
const status = () => editor().querySelector('footer [role="status"]')!.textContent;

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

/** Opens the searchable select named `name` and picks the option `option`. */
async function pick(name: string, option: string) {
  await click(control('button[role="combobox"]', name));
  const found = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (each) => each.textContent === option,
  );
  if (!found) throw new Error(`No option ${option} in ${name}`);
  await click(found);
}

async function submit() {
  await act(async () => editor().requestSubmit());
  await settle();
}

test('Tarefas seguintes lists one card per type and opens the first rule in the editor', async () => {
  await show(
    <ChainRulesEditor
      boardId={BOARD}
      saved={[webRule, bugRule]}
      types={types}
      onUnsavedChange={() => {}}
    />,
  );

  const card = control<HTMLElement>('article', 'Implementação Web');
  expect(card.getAttribute('aria-current')).toBe('true');
  expect(card.textContent).toContain('Revisar o código (até 2h) → Testar funcionalidade');
  expect(editor().getAttribute('aria-label')).toBe('Regra de Implementação Web');
  expect(summary()).toBe(
    'Quando uma tarefa deste quadro é do tipo Implementação Web, então ela recebe as tarefas seguintes Revisar o código (até 2h) e Testar funcionalidade, nesta ordem.',
  );
});

test('saving a chain rule sends the board’s other rules unchanged', async () => {
  vi.mocked(api.putChainRules).mockImplementation(async (_board, body) => ({
    items: body.rules.map((rule) => (rule.triggerTypeId === 't-web' ? webRule : bugRule)),
    tasksToUpdate: 12,
  }));
  const unsaved: boolean[] = [];
  await show(
    <ChainRulesEditor
      boardId={BOARD}
      saved={[webRule, bugRule]}
      types={types}
      onUnsavedChange={(hasUnsaved) => unsaved.push(hasUnsaved)}
    />,
  );

  await type(control<HTMLInputElement>('input', 'Duração máxima de Revisar o código'), '3h');
  expect(status()).toBe('Alterações não salvas');
  expect(unsaved.at(-1)).toBe(true);
  await submit();

  expect(api.putChainRules).toHaveBeenCalledWith(BOARD, {
    rules: [
      {
        triggerTypeId: 't-web',
        followups: [
          { typeId: 't-review', maxDurationMinutes: 180 },
          { typeId: 't-test', maxDurationMinutes: null },
        ],
      },
      { triggerTypeId: 't-bug', followups: [{ typeId: 't-test', maxDurationMinutes: 60 }] },
    ],
  });
  expect(status()).toBe('Regra salva: 12 tarefas mudam com ela');
});

test('Apagar sends the list without the open rule and opens the next one', async () => {
  vi.mocked(api.putChainRules).mockResolvedValue({ items: [bugRule], tasksToUpdate: 1 });
  await show(
    <ChainRulesEditor
      boardId={BOARD}
      saved={[webRule, bugRule]}
      types={types}
      onUnsavedChange={() => {}}
    />,
  );

  await click(control('button', 'Apagar'));

  expect(api.putChainRules).toHaveBeenCalledWith(BOARD, {
    rules: [{ triggerTypeId: 't-bug', followups: [{ typeId: 't-test', maxDurationMinutes: 60 }] }],
  });
  expect(status()).toBe('Regra apagada: 1 tarefa fica sem as etapas dela');
});

test('opening another rule with unsaved changes asks first, and Descartar goes on', async () => {
  await show(
    <ChainRulesEditor
      boardId={BOARD}
      saved={[webRule, bugRule]}
      types={types}
      onUnsavedChange={() => {}}
    />,
  );
  await type(control<HTMLInputElement>('input', 'Duração máxima de Revisar o código'), '3h');

  await click(control('button', 'Bug'));
  const ask = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
  expect(ask.textContent).toContain('Descartar as alterações nas regras?');

  const discard = [...ask.querySelectorAll('button')].find(
    (button) => button.textContent === 'Descartar',
  );
  await click(discard!);
  expect(editor().getAttribute('aria-label')).toBe('Regra de Bug');
});

test('+ Nova starts a rule with no type, which cannot be saved until one is picked', async () => {
  await show(
    <ChainRulesEditor boardId={BOARD} saved={[webRule]} types={types} onUnsavedChange={() => {}} />,
  );

  await click(control('button', 'Nova regra de tarefas seguintes'));

  expect(editor().getAttribute('aria-label')).toBe('Nova regra de tarefas seguintes');
  expect(
    control<HTMLElement>('article', 'Nova regra de tarefas seguintes').getAttribute('aria-current'),
  ).toBe('true');
  expect(editor().textContent).toContain('Escolha o tipo para montar as tarefas seguintes.');
  expect(control<HTMLButtonElement>('button', 'Salvar').disabled).toBe(true);
});

test('Regras de colunas shows each rule as a card titled by its column', async () => {
  vi.mocked(api.columnRules).mockResolvedValue([sqlRule]);
  await show(<ColumnRulesEditor board={board} types={types} onUnsavedChange={() => {}} />);

  const card = control<HTMLElement>('article', 'Para entrar em Entregue');
  expect(card.textContent).toContain('exige anexo .sql · todos os tipos');
  expect(editor().getAttribute('aria-label')).toBe('Editar a regra de Entregue');
  expect(summary()).toBe(
    'Quando uma tarefa for entrar em Entregue, então ela precisa ter anexo .sql.',
  );
});

test('a new column rule is created and then stays open as the saved rule', async () => {
  vi.mocked(api.columnRules).mockResolvedValue([]);
  vi.mocked(api.createColumnRule).mockResolvedValue([sqlRule]);
  await show(<ColumnRulesEditor board={board} types={types} onUnsavedChange={() => {}} />);
  expect(container.textContent).toContain('Nenhuma regra ainda');
  expect(editor().getAttribute('aria-label')).toBe('Nova regra de coluna');

  await pick('Coluna', 'Entregue');
  await type(editor().querySelector<HTMLInputElement>('input[placeholder=".sql, .zip"]')!, 'sql');
  await submit();

  expect(api.createColumnRule).toHaveBeenCalledWith(BOARD, {
    stageId: 's-done',
    requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
    taskTypeIds: null,
  });
  expect(editor().getAttribute('aria-label')).toBe('Editar a regra de Entregue');
  expect(status()).toBe('Regra salva');
});
