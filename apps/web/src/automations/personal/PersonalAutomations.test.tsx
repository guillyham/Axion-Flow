// @vitest-environment happy-dom
// Eu › Automações as a person uses it: the rules on the left, the guided builder of the open one on
// the right. Requests are mocked; nothing reaches the network.
import type { PersonalAutomationResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../api.js';
import '../../i18n/index.js';
import { PersonalAutomations } from './PersonalAutomations.js';

vi.mock('../../api.js', () => ({
  api: {
    personalAutomations: vi.fn(),
    createPersonalAutomation: vi.fn(),
    updatePersonalAutomation: vi.fn(),
    deletePersonalAutomation: vi.fn(),
    simulatePersonalAutomation: vi.fn(),
    boards: vi.fn(),
    projects: vi.fn(),
    taskTypes: vi.fn(),
    filterStages: vi.fn(),
    tags: vi.fn(),
    followablePeople: vi.fn(),
    me: vi.fn(),
  },
}));

const ME = '01JUSER00000000000000000ME';

const rule = (
  id: string,
  fields: Partial<PersonalAutomationResponse> = {},
): PersonalAutomationResponse => ({
  id,
  name: `Regra ${id}`,
  description: '',
  isEnabled: true,
  trigger: 'timer_started',
  actorScope: 'me',
  triggerStageId: null,
  conditions: {
    boardId: null,
    projectId: null,
    taskTypeId: null,
    stageId: null,
    tag: null,
    urgency: null,
    assignee: null,
    delivery: null,
  },
  actions: [{ kind: 'follow' }],
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
  stats: {
    runsLast30Days: 0,
    lastRanAt: null,
    lastTaskNumber: null,
    problemsLast30Days: 0,
    lastProblem: null,
  },
  ...fields,
});

const answerMe = rule('R1', {
  name: 'Responder quem me chama',
  trigger: 'mentioned',
  actorScope: 'others',
  actions: [{ kind: 'set_urgent' }, { kind: 'follow' }, { kind: 'notify_me' }],
  stats: {
    runsLast30Days: 34,
    lastRanAt: '2026-12-02T10:00:00.000Z',
    lastTaskNumber: 64181,
    problemsLast30Days: 1,
    lastProblem: { reason: 'not_allowed', taskNumber: 64181, at: '2026-12-02T10:00:00.000Z' },
  },
});
const cleanUp = rule('R2', { name: 'Limpar ao entregar', trigger: 'task_delivered' });

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(api.personalAutomations).mockResolvedValue({ items: [answerMe, cleanUp] });
  vi.mocked(api.boards).mockResolvedValue([]);
  vi.mocked(api.projects).mockResolvedValue([]);
  vi.mocked(api.taskTypes).mockResolvedValue({ items: [] });
  vi.mocked(api.filterStages).mockResolvedValue([]);
  vi.mocked(api.tags).mockResolvedValue([]);
  vi.mocked(api.followablePeople).mockResolvedValue([{ id: ME, name: 'Felipe' }]);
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

async function showScreen() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <PersonalAutomations meId={ME} />
      </QueryClientProvider>,
    );
  });
  await settle();
}

/** The control whose accessible name (aria-label or text) is `name`. */
function control<Element extends HTMLElement>(selector: string, name: string): Element {
  const found = [...document.querySelectorAll<Element>(selector)].find(
    (element) =>
      element.getAttribute('aria-label') === name || element.textContent?.trim() === name,
  );
  if (!found) throw new Error(`No ${selector} named ${name}`);
  return found;
}

/** The field a visible <label> names. */
function labelled(text: string): HTMLInputElement {
  const label = [...document.querySelectorAll('label')].find(
    (each) => each.textContent?.trim() === text,
  );
  return document.getElementById(label!.htmlFor) as HTMLInputElement;
}

const builder = () =>
  container.querySelector<HTMLFormElement>('form[aria-label="Editar automação"]')!;
const summary = () => builder().querySelector('[aria-label="Em resumo"] > p')!.textContent;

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

/** The trigger tile's radio, by the tile's text. */
function tile(name: string): HTMLInputElement {
  const label = [...builder().querySelectorAll('label')].find(
    (each) => each.querySelector('input[type="radio"]') && each.textContent?.startsWith(name),
  );
  return label!.querySelector('input')!;
}

test('opens the first rule, with its run count, its problem and its sentence', async () => {
  await showScreen();

  const card = control<HTMLElement>('article', 'Responder quem me chama');
  expect(card.getAttribute('aria-current')).toBe('true');
  expect(card.textContent).toContain('Me mencionarem → marcar como urgente, seguir a tarefa');
  expect(card.textContent).toContain('34 vezes em 30 dias · 1 não pôde agir');
  expect(card.querySelector('[title]')!.getAttribute('title')).toBe(
    'Última vez, na #64181: você não tem permissão para isso',
  );
  expect(tile('Me mencionarem').checked).toBe(true);
  expect(summary()).toBe(
    'Quando alguém me mencionar num comentário, então marcar como urgente, seguir a tarefa e me avisar.',
  );
  // A mention is always someone else's, so there is no "Por" to choose.
  expect(builder().querySelector('[role="combobox"]')).toBeNull();
});

test('a new trigger offers whose action starts it and marks the change as unsaved', async () => {
  await showScreen();

  await click(tile('Tarefa criada'));

  const scope = control<HTMLButtonElement>('button[role="combobox"]', 'Por');
  expect(scope.textContent).toBe('outra pessoa');
  await click(scope);
  expect(
    [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent),
  ).toEqual(['mim', 'outra pessoa', 'qualquer pessoa']);
  expect(builder().querySelector('[role="status"]')!.textContent).toBe('Alterações não salvas');
  expect(summary()).toContain('Quando outra pessoa criar uma tarefa,');
});

test('opening another rule with unsaved changes asks first, and Descartar goes on', async () => {
  await showScreen();
  await click(tile('Tarefa criada'));

  await click(control('button', 'Limpar ao entregar'));
  const question = document.querySelector('[role="alertdialog"]')!;
  expect(question.textContent).toContain('Descartar as alterações desta automação?');
  expect(
    control<HTMLElement>('article', 'Responder quem me chama').getAttribute('aria-current'),
  ).toBe('true');

  const discard = [...question.querySelectorAll('button')].find(
    (button) => button.textContent === 'Descartar',
  );
  await click(discard!);
  expect(control<HTMLElement>('article', 'Limpar ao entregar').getAttribute('aria-current')).toBe(
    'true',
  );
  expect(tile('Tarefa entregue').checked).toBe(true);
});

test('saves a new rule as the server takes it', async () => {
  vi.mocked(api.createPersonalAutomation).mockImplementation(async (body) => {
    const created = rule('R3', body);
    // The list read again after the save holds the new rule, as the server's would.
    vi.mocked(api.personalAutomations).mockResolvedValue({ items: [answerMe, cleanUp, created] });
    return created;
  });
  await showScreen();

  await click(control('button', 'Nova automação'));
  await type(control<HTMLInputElement>('input', 'Nome da automação'), 'Seguir o que eu crio');
  await click(control('button', 'Adicionar ação'));
  await click(control('button', 'Seguir a tarefa'));
  await click(control('button', 'Salvar'));

  expect(api.createPersonalAutomation).toHaveBeenCalledWith({
    name: 'Seguir o que eu crio',
    description: '',
    isEnabled: true,
    trigger: 'timer_started',
    actorScope: 'me',
    triggerStageId: null,
    conditions: {
      boardId: null,
      projectId: null,
      taskTypeId: null,
      stageId: null,
      tag: null,
      urgency: null,
      assignee: null,
      delivery: null,
    },
    actions: [{ kind: 'follow' }],
  });
  expect(control<HTMLElement>('article', 'Seguir o que eu crio').getAttribute('aria-current')).toBe(
    'true',
  );
  expect(builder().querySelector('[role="status"]')).toBeNull();
});

test('Salvar names what is still missing instead of saving', async () => {
  await showScreen();

  await click(control('button', 'Nova automação'));
  await type(control<HTMLInputElement>('input', 'Nome da automação'), 'Incompleta');
  await click(control('button', 'Salvar'));

  expect(api.createPersonalAutomation).not.toHaveBeenCalled();
  expect(builder().querySelector('[role="alert"]')!.textContent).toBe(
    'Adicione ao menos uma ação.',
  );
});

test('Simular lists what each action would do, and changes nothing', async () => {
  vi.mocked(api.simulatePersonalAutomation).mockResolvedValue({
    conditionsMatch: true,
    actions: [
      { position: 0, kind: 'set_urgent', outcome: 'would_change', reason: null },
      { position: 1, kind: 'follow', outcome: 'no_change', reason: null },
      { position: 2, kind: 'notify_me', outcome: 'skipped', reason: 'not_visible' },
    ],
  });
  await showScreen();

  await type(labelled('Testar com a tarefa'), '64181');
  await click(control('button', 'Simular'));

  expect(api.simulatePersonalAutomation).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Responder quem me chama', trigger: 'mentioned' }),
    64181,
  );
  const lines = [...builder().querySelectorAll('[aria-label="Resultado da simulação"] li')];
  expect(lines.map((line) => line.textContent)).toEqual([
    '✓As condições batem.',
    '✓Marcar como urgente: mudaria a tarefa.',
    '–Seguir a tarefa: nada muda.',
    '–Avisar a mim: não agiria, você não vê esta tarefa.',
  ]);
  expect(api.updatePersonalAutomation).not.toHaveBeenCalled();
});
