// @vitest-environment happy-dom
// Tarefas encadeadas with Planejamento merged in (owner's combined design, 2026-12-03): on a task a
// "Criar em outro quadro" rule acts on, "Vai para" and "Projeto" under the heading, one row per step (the task's
// own chain, then the rule's steps it does not list), each with where it is created, its person
// and its hours; the foot with who agreed them, when, and the total; the lock once the rule has
// created its task. Plain chain steps keep Criar and get a person too. A task no rule acts on looks
// as before. Requests are mocked; nothing reaches the network.
import type {
  ClientResponse,
  ProjectResponse,
  BoardCapacityResponse,
  BoardListItemResponse,
  BoardDetailResponse,
  TaskPlanningResponse,
  TaskResponse,
  UserResponse,
} from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import '../i18n/index.js';
import { ChainPanel } from './ChainPanel.js';

vi.mock('../api.js', () => ({
  api: {
    taskPlanning: vi.fn(),
    setPlannedEstimate: vi.fn(),
    setPlannedTarget: vi.fn(),
    setPlannedProject: vi.fn(),
    setPlannedTitle: vi.fn(),
    projects: vi.fn(),
    clients: vi.fn(),
    setPlannedAssignee: vi.fn(),
    setFollowupPlannedAssignee: vi.fn(),
    visibleTaskLinks: vi.fn(),
    boards: vi.fn(),
    users: vi.fn(),
    boardPeople: vi.fn(),
    board: vi.fn(),
    boardCapacity: vi.fn(),
    setChainSteps: vi.fn(),
    setChainEnabled: vi.fn(),
    setPlannedSteps: vi.fn(),
    setPlannedOngoing: vi.fn(),
    taskTypes: vi.fn(),
    createRuleTasks: vi.fn(),
  },
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ...rest }: Record<string, unknown>) => {
    const number = (params as { number?: string } | undefined)?.number ?? '';
    return (
      <a href={(to as string).replace('$number', number)} {...rest}>
        {children as ReactNode}
      </a>
    );
  },
}));

const WEB = '01JTYPE00000000000000WEB00';
const REVIEW = '01JTYPE0000000000000REV000';
const TEST_SIMPLE = '01JTYPE000000000000TSTSMP0';
const TEST_MEDIUM = '01JTYPE000000000000TSTMED0';
const SPEC_BOARD = '01JBOARD0000000000000SPEC0';
const SPRINT_161 = '01JBOARD000000000000SPR161';
const SPRINT_162 = '01JBOARD000000000000SPR162';
const PROJECT_123 = '01JPROJ00000000000000PR123';
const WEB_BUILD = '01JPROJ0000000000000WEB001';
const OLD_PROJECT = '01JPROJ0000000000000OLD001';
const felipe = { id: '01JUSER0000000000000FELIPE', name: 'Felipe Lima' };
const rafael = { id: '01JUSER0000000000000RAFAEL', name: 'Rafael Dias' };

const sprint161 = {
  id: SPRINT_161,
  name: 'Sprint 161',
  sprintStartsOn: '2026-12-01',
  sprintEndsOn: '2026-12-12',
};

const pendingStep = (id: string, typeId: string, typeName: string, position: number) => ({
  id,
  round: 1,
  position,
  typeId,
  typeName,
  maxDurationMinutes: null,
  isOngoing: false,
  task: null,
});

/** Task #64228 on Especificação, whose own chain was set when it was created. */
const specTask = {
  number: 64228,
  title: '123',
  boardId: SPEC_BOARD,
  projectId: PROJECT_123,
  canEdit: true,
  canDelete: true,
  canOpenBoard: true,
  isLocked: false,
  chain: {
    isEnabled: true,
    main: null,
    followups: [
      pendingStep('f1', WEB, 'Implementação Web', 1),
      pendingStep('f2', REVIEW, 'Revisar o código', 2),
      pendingStep('f3', TEST_MEDIUM, 'Testar funcionalidade - médio', 3),
    ],
  },
} as unknown as TaskResponse;

/** #64233: its board has no chain of its own, only the cross-board rule. */
const noChainTask = {
  ...specTask,
  number: 64233,
  chain: { main: null, followups: [], isEnabled: true },
} as TaskResponse;

type Row = TaskPlanningResponse['groups'][number]['rows'][number];

const row = (typeId: string, typeName: string, role: Row['role'], minutes: number | null): Row => ({
  typeId,
  typeName,
  role,
  estimateMinutes: minutes,
  isOngoing: false,
  plannedAssignee: null,
  task: null,
});

/** The rule creates Implementação Web on Sprint 161, then Sprint 161's own chain for it. */
function planningWith(
  minutes: [number | null, number | null, number | null],
): TaskPlanningResponse {
  const [web, review, test] = minutes;
  return {
    groups: [
      {
        automationId: 'r1',
        automationName: 'Especificação pronta → Sprint',
        targetMode: 'current_sprint',
        target: sprint161,
        ruleTarget: sprint161,
        chosenBoardId: null,
        chosenProject: null,
        chosenTitle: null,
        createdTask: null,
        assignablePeople: [felipe, rafael],
        isAwaitingCreation: false,
        rows: [
          row(WEB, 'Implementação Web', 'created', web),
          row(REVIEW, 'Revisar o código', 'followup', review),
          row(TEST_SIMPLE, 'Testar funcionalidade - simples', 'followup', test),
        ],
      },
    ],
    lastChange: { by: { id: felipe.id, name: 'Felipe' }, at: '2026-12-03T15:00:00.000Z' },
    canEdit: true,
    plannedFrom: null,
  };
}

const noRule: TaskPlanningResponse = {
  groups: [],
  lastChange: null,
  canEdit: false,
  plannedFrom: null,
};

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(api.boards).mockResolvedValue([
    { id: SPEC_BOARD, name: 'Especificação', acceptsNewTasks: true },
    { id: SPRINT_161, name: 'Sprint 161', acceptsNewTasks: true },
    { id: SPRINT_162, name: 'Sprint 162', acceptsNewTasks: true },
    { id: '01JBOARD000000000000SPR150', name: 'Sprint 150', acceptsNewTasks: false },
  ] as BoardListItemResponse[]);
  vi.mocked(api.users).mockResolvedValue([
    { ...felipe, isActive: true },
    { ...rafael, isActive: true },
  ] as UserResponse[]);
  vi.mocked(api.boardPeople).mockResolvedValue({
    userIds: [felipe.id, rafael.id],
    people: [felipe, rafael].map(({ id }) => ({ id, assignable: true })),
  });
  vi.mocked(api.clients).mockResolvedValue([
    { id: 'c1', name: 'Agência' },
    { id: 'c2', name: 'Loja' },
  ] as ClientResponse[]);
  vi.mocked(api.projects).mockResolvedValue([
    { id: PROJECT_123, name: '123', clientId: 'c1', isClosed: false },
    { id: WEB_BUILD, name: 'web build 01', clientId: 'c2', isClosed: false },
    { id: OLD_PROJECT, name: 'Encerrado', clientId: 'c2', isClosed: true },
  ] as ProjectResponse[]);
  // Not a sprint unless a test says so: the picker then shows no Disponível hours.
  vi.mocked(api.board).mockResolvedValue({ isSprint: false } as BoardDetailResponse);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Atribuir tarefas at "todos": the server's list of who may be planned is the whole answer.
  client.setQueryData(['me'], {
    id: 'ana',
    profile: { isAdministrator: false, permissions: ['tasks.assign'], reaches: {} },
  } as never);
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

async function show(task: TaskResponse, onCreate: (id: string) => void = () => {}) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <ChainPanel task={task} creatingFollowupId={null} onCreate={onCreate} />
      </QueryClientProvider>,
    );
  });
  await settle();
  await settle();
}

/** Each step after the main task: its name, its sub line and whether it offers Criar. */
function steps() {
  return [...container.querySelectorAll('.chain__item')].slice(1).map((item) => ({
    head: item.querySelector('.chain__head')!.textContent,
    sub: item.querySelector('.chain__sub')!.textContent,
    hasCreate: item.querySelector('.chain__create') !== null,
  }));
}

const hours = (type: string) =>
  container.querySelector<HTMLInputElement>(`input[aria-label="Horas de ${type}"]`)!;
// "Vai para" and "Projeto" are searchable selects (SelectField): a field showing the choice, and a
// list of options it opens.
const goesTo = () =>
  container.querySelector<HTMLButtonElement>('.planning__target [role="combobox"]')!;
const projectSelect = () =>
  container.querySelector<HTMLButtonElement>('.planning__target--project [role="combobox"]')!;

/** The options the field lists, in order, with the group each one sits under. */
async function listedChoices(field: HTMLButtonElement) {
  await click(field);
  const options = [...container.querySelectorAll('[role="option"]')].map((option) => ({
    name: option.textContent,
    group: option.closest('[role="group"]')?.querySelector('.search-picker__heading')?.textContent,
  }));
  await click(field);
  return options;
}

/** Opens the field and picks the option named `name`. */
async function choose(field: HTMLButtonElement, name: string) {
  await click(field);
  const option = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (candidate) => candidate.textContent === name,
  );
  await click(option!);
}
const personButton = (type: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label^="Quem faz ${type}:"]`)!;

/** Types `text` into a box as a person would: the value changes and React hears the input. */
async function typeInto(box: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function leave(box: HTMLInputElement) {
  await act(async () => {
    box.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await settle();
}

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await settle();
}

/** Opens a step's person list and picks someone there by name. */
async function pickPerson(type: string, name: string) {
  await click(personButton(type));
  const option = [...container.querySelectorAll('.chain__people label')].find((label) =>
    label.textContent?.endsWith(name),
  )!;
  await click(option.querySelector('input')!);
}

test('one list: the heading, Vai para, the main task, each step with its person and hours, the foot', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, null]));
  await show(noChainTask);

  expect(container.querySelector('h2')!.textContent).toBe('Tarefas encadeadas');
  expect(container.querySelector('.chain__hint')!.textContent).toBe(
    'quem faz e horas da planning · criadas ao entregar esta tarefa',
  );
  expect(goesTo().textContent).toBe('Sprint atual (Sprint 161)');
  expect(container.querySelector('.chain__item .chain__head')!.textContent).toBe(
    '#64233 123 esta tarefa',
  );
  expect(steps()).toEqual([
    {
      head: 'Implementação Web',
      sub: 'nasce na Sprint 161 · ninguém ainda',
      hasCreate: false,
    },
    { head: 'Revisar o código', sub: 'seguinte em Sprint 161 · ninguém ainda', hasCreate: false },
    {
      head: 'Testar funcionalidade - simples',
      sub: 'seguinte em Sprint 161 · ninguém ainda',
      hasCreate: false,
    },
  ]);
  expect(hours('Implementação Web').value).toBe('10:00');
  expect(hours('Revisar o código').value).toBe('01:30');
  expect(hours('Testar funcionalidade - simples').placeholder).toBe('00:00');
  expect(personButton('Implementação Web').textContent).toBe('+');
  expect(container.querySelector('.chain__foot')!.textContent).toBe(
    'Combinado em 03/12 por FelipeTotal 11:30',
  );
  expect(container.querySelector('.planning__missing')!.textContent).toBe(
    'Falta a estimativa de Testar funcionalidade - simples.',
  );
  expect(container.querySelector('.planning__missing svg')).not.toBeNull();
});

// Regression (owner report 2026-12-03): #64228 showed Criar on the steps the board rule creates
// on the sprint, as if someone had to create them by hand.
test('the task’s own steps come first; a step the rule does not create keeps Criar', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, 30]));
  await show(specTask);

  expect(steps()).toEqual([
    { head: 'Implementação Web', sub: 'nasce na Sprint 161 · ninguém ainda', hasCreate: false },
    { head: 'Revisar o código', sub: 'seguinte em Sprint 161 · ninguém ainda', hasCreate: false },
    {
      head: 'Testar funcionalidade - médio',
      sub: 'Ainda não criada · sem duração máxima · ninguém ainda',
      hasCreate: true,
    },
    // The sprint's own test step, which the rule creates too.
    {
      head: 'Testar funcionalidade - simples',
      sub: 'seguinte em Sprint 161 · ninguém ainda',
      hasCreate: false,
    },
  ]);
});

test('a step’s person is picked from those who may be assigned where it goes', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, 30]));
  const picked = planningWith([600, 90, 30]);
  picked.groups[0]!.rows[1]!.plannedAssignee = { ...rafael, canUnassign: true };
  vi.mocked(api.setPlannedAssignee).mockResolvedValue(picked);
  await show(noChainTask);

  await pickPerson('Revisar o código', 'Rafael Dias');

  expect(api.setPlannedAssignee).toHaveBeenCalledWith(64233, REVIEW, rafael.id);
  expect(steps()[1]!.sub).toBe('seguinte em Sprint 161 · Rafael Dias');
  expect(personButton('Revisar o código').querySelector('.avatar')).not.toBeNull();
});

// Ported from the first Planejamento people design (cross-board-polish, 1b8ba9a0): as in the
// Alocados picker, each person shows their free hours where the step goes, less the step's own.
test('the person list says each person’s free hours on the sprint the step goes to', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, 30]));
  vi.mocked(api.board).mockResolvedValue({ isSprint: true } as BoardDetailResponse);
  vi.mocked(api.boardCapacity).mockResolvedValue({
    participants: [
      { userId: felipe.id, freeMinutes: 900 },
      { userId: rafael.id, freeMinutes: 60 },
    ],
  } as BoardCapacityResponse);
  await show(noChainTask);

  await click(personButton('Implementação Web'));
  await settle();

  expect(api.boardCapacity).toHaveBeenCalledWith(SPRINT_161);
  const list = container.querySelector('.chain__people')!;
  expect(list.querySelector('.chain__people-head')!.textContent).toBe('PessoaDisponível');
  const hours = [...list.querySelectorAll('label')].map(
    (label) => label.querySelector('small')?.textContent ?? '',
  );
  expect(hours).toEqual(['', '15h livres', '1h livres · excede em 9h']);
});

// Owner rule 2026-12-08: every select searches. Quem faz picks one person from the board's people.
test('the Quem faz list searches its people, ignoring case and accents', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([120, 60, null]));
  await show(noChainTask);
  await click(personButton('Implementação Web'));

  const search = container.querySelector<HTMLInputElement>('.chain__people input[type="search"]')!;
  expect(search).toBe(document.activeElement);
  await typeInto(search, 'RAFAÉL');
  const names = [...container.querySelectorAll('.chain__people-name')].map(
    (name) => name.textContent,
  );
  expect(names).toEqual(['Rafael Dias']);

  await typeInto(search, 'ninguém com esse nome');
  expect(container.querySelectorAll('.chain__people-name')).toHaveLength(0);
  expect(container.querySelector('.chain__people')!.textContent).toContain('Nada encontrado.');
});

test('a row’s hours are saved on their own when the box is left', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([120, 60, null]));
  vi.mocked(api.setPlannedEstimate).mockResolvedValue(planningWith([120, 60, 90]));
  await show(noChainTask);

  const box = hours('Testar funcionalidade - simples');
  await typeInto(box, '1:30');
  await leave(box);

  expect(api.setPlannedEstimate).toHaveBeenCalledWith(64233, TEST_SIMPLE, 90);
  expect(hours('Testar funcionalidade - simples').value).toBe('01:30');
  expect(container.querySelector('.planning__missing')).toBeNull();
});

// Regression (owner report 2026-12-03): the box had no mask, "0030" stayed raw (and was read as
// 30 hours), and the Total said 140h. It is the app's hours box, HH:MM as every estimate.
test.each([
  ['0030', '00:30', 30],
  ['130', '1:30', 90],
  ['10', '10', 600],
])('typing %s shows %s and saves %i minutes', async (typed, shown, minutes) => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, null, null]));
  vi.mocked(api.setPlannedEstimate).mockImplementation(async () =>
    planningWith([600, minutes, null]),
  );
  await show(noChainTask);

  const box = hours('Revisar o código');
  await typeInto(box, typed);
  expect(box.value).toBe(shown);
  await leave(box);

  expect(api.setPlannedEstimate).toHaveBeenCalledWith(64233, REVIEW, minutes);
});

test('minutes past 59 are refused and left out of the total', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, null, null]));
  await show(noChainTask);

  const box = hours('Revisar o código');
  await typeInto(box, '0075');
  await leave(box);

  expect(api.setPlannedEstimate).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')!.textContent).toBe(
    'Use horas:minutos, como 01:30.',
  );
  expect(container.querySelector('.chain__foot strong')!.textContent).toBe('10:00');
});

test('the task may go to another board than the rule’s, and back', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([120, 60, null]));
  const chosen = planningWith([120, null, null]);
  chosen.groups[0] = {
    ...chosen.groups[0]!,
    target: { ...sprint161, id: SPRINT_162, name: 'Sprint 162' },
    chosenBoardId: SPRINT_162,
    rows: chosen.groups[0]!.rows.slice(0, 1),
  };
  vi.mocked(api.setPlannedTarget).mockResolvedValue(chosen);
  await show(noChainTask);

  // Its own board, the rule's target (the first option already) and a locked board are not offered.
  const names = (await listedChoices(goesTo())).map((option) => option.name);
  expect(names).toEqual(['Sprint atual (Sprint 161)', 'Sprint 162']);
  await choose(goesTo(), 'Sprint 162');

  expect(api.setPlannedTarget).toHaveBeenCalledWith(64233, 'r1', SPRINT_162);
  expect(container.textContent).toContain('Escolhido só para esta tarefa');
  expect(steps()).toEqual([
    { head: 'Implementação Web', sub: 'nasce em Sprint 162 · ninguém ainda', hasCreate: false },
  ]);
});

test('once the rule created its task, the steps are a record: tasks, people and hours as text', async () => {
  const created = planningWith([120, 60, 90]);
  created.groups[0] = {
    ...created.groups[0]!,
    chosenProject: { id: WEB_BUILD, name: 'web build 01' },
    createdTask: { number: 64229, boardName: 'Sprint 161', projectName: 'web build 01' },
  };
  created.groups[0].rows[0] = {
    ...created.groups[0].rows[0]!,
    plannedAssignee: { ...felipe, canUnassign: true },
    task: {
      number: 64229,
      title: 'Cadastro de descontos',
      stageName: 'Backlog',
      isDone: false,
      assignees: [felipe],
    },
  };
  created.groups[0].rows[1]!.plannedAssignee = { ...rafael, canUnassign: true };
  vi.mocked(api.taskPlanning).mockResolvedValue(created);
  vi.mocked(api.visibleTaskLinks).mockResolvedValue({ items: [] });
  await show(noChainTask);

  expect(container.querySelector('[role="combobox"]')).toBeNull();
  expect(
    [...container.querySelectorAll('.planning__went')].map((line) => line.textContent),
  ).toEqual(['Foi para Sprint 161: #64229', 'Foi para o projeto web build 01']);
  // The chain's own switch sits in the heading; the plan itself has nothing to type or pick.
  expect(container.querySelector('.chain__content input')).toBeNull();
  expect(container.querySelector('.chain__person-button')).toBeNull();
  expect(steps()).toEqual([
    { head: '#64229 Cadastro de descontos', sub: 'Implementação Web · Backlog', hasCreate: false },
    { head: 'Revisar o código', sub: 'seguinte em Sprint 161 · Rafael Dias', hasCreate: false },
    {
      head: 'Testar funcionalidade - simples',
      sub: 'seguinte em Sprint 161 · ninguém ainda',
      hasCreate: false,
    },
  ]);
  const shown = [...container.querySelectorAll('.planning__hours-text')].map(
    (cell) => cell.textContent,
  );
  expect(shown).toEqual(['02:00', '01:00', '01:30']);
});

test('someone who may not edit the task reads the plan as text', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue({
    ...planningWith([120, 60, null]),
    canEdit: false,
  });
  await show({ ...noChainTask, canEdit: false } as TaskResponse);
  // The chain's switch, greyed out, is in the heading; nothing in the plan takes input.

  expect(container.querySelector('.chain__content input')).toBeNull();
  expect(container.querySelector('[role="combobox"]')).toBeNull();
  expect(container.querySelector('.chain__person-button')).toBeNull();
  expect(container.textContent).toContain('Vai para a sprint atual: Sprint 161');
  expect(container.textContent).toContain('Vai para o projeto 123');
});

test('the rule’s task may go to another project than this task’s, and back', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([120, 60, null]));
  const chosen = planningWith([120, 60, null]);
  chosen.groups[0] = {
    ...chosen.groups[0]!,
    chosenProject: { id: WEB_BUILD, name: 'web build 01' },
  };
  vi.mocked(api.setPlannedProject).mockResolvedValueOnce(chosen);
  vi.mocked(api.setPlannedProject).mockResolvedValueOnce(planningWith([120, 60, null]));
  await show(noChainTask);

  // This task's own project comes first; a closed project is not offered, and there is no
  // "Sem projeto". Each client's projects sit under its name.
  expect(projectSelect().textContent).toBe('Projeto desta tarefa (123)');
  expect(await listedChoices(projectSelect())).toEqual([
    { name: 'Projeto desta tarefa (123)', group: undefined },
    { name: 'web build 01', group: 'Loja' },
  ]);
  await choose(projectSelect(), 'web build 01');

  expect(api.setPlannedProject).toHaveBeenCalledWith(64233, 'r1', WEB_BUILD);
  expect(projectSelect().textContent).toBe('web build 01');
  expect(container.textContent).toContain('Escolhido só para esta tarefa; as Tarefas seguintes');

  await choose(projectSelect(), 'Projeto desta tarefa (123)');
  expect(api.setPlannedProject).toHaveBeenLastCalledWith(64233, 'r1', null);
});

test('someone who may not edit the task reads the project chosen as text', async () => {
  const chosen = { ...planningWith([120, 60, null]), canEdit: false };
  chosen.groups[0] = {
    ...chosen.groups[0]!,
    chosenProject: { id: WEB_BUILD, name: 'web build 01' },
  };
  vi.mocked(api.taskPlanning).mockResolvedValue(chosen);
  await show({ ...noChainTask, canEdit: false } as TaskResponse);
  // The chain's switch, greyed out, is in the heading; nothing in the plan takes input.

  expect(container.querySelector('[role="combobox"]')).toBeNull();
  expect(container.textContent).toContain(
    'Vai para o projeto web build 01, escolhido nesta tarefa',
  );
});

const titleField = () =>
  container.querySelector<HTMLInputElement>('.planning__target--title input')!;

test('the rule’s task may take another title than this task’s, and clearing it gives this one back', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([120, 60, null]));
  const planned = planningWith([120, 60, null]);
  planned.groups[0] = { ...planned.groups[0]!, chosenTitle: 'Cadastro na sprint' };
  vi.mocked(api.setPlannedTitle).mockResolvedValueOnce(planned);
  vi.mocked(api.setPlannedTitle).mockResolvedValueOnce(planningWith([120, 60, null]));
  await show(noChainTask);

  // This task's title until another is planned.
  expect(titleField().value).toBe('123');
  await typeInto(titleField(), '  Cadastro na sprint ');
  await leave(titleField());

  expect(api.setPlannedTitle).toHaveBeenCalledWith(64233, 'r1', 'Cadastro na sprint');
  expect(titleField().value).toBe('Cadastro na sprint');
  expect(container.textContent).toContain('Só para a tarefa criada');

  await typeInto(titleField(), '');
  await leave(titleField());
  expect(api.setPlannedTitle).toHaveBeenLastCalledWith(64233, 'r1', null);
  expect(titleField().value).toBe('123');
});

test('leaving the title as it was saves nothing', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([120, 60, null]));
  await show(noChainTask);

  await typeInto(titleField(), '123 ');
  await leave(titleField());

  expect(api.setPlannedTitle).not.toHaveBeenCalled();
});

test('someone who may not edit the task reads the title planned as text', async () => {
  const planned = { ...planningWith([120, 60, null]), canEdit: false };
  planned.groups[0] = { ...planned.groups[0]!, chosenTitle: 'Cadastro na sprint' };
  vi.mocked(api.taskPlanning).mockResolvedValue(planned);
  await show({ ...noChainTask, canEdit: false } as TaskResponse);
  // The chain's switch, greyed out, is in the heading; nothing in the plan takes input.

  expect(container.querySelector('.planning__target--title')).toBeNull();
  expect(container.textContent).toContain(
    'Será criada como “Cadastro na sprint”, título escolhido nesta tarefa',
  );
});

test('once the rule created its task, the title planned is a record', async () => {
  const created = planningWith([120, 60, 90]);
  created.groups[0] = {
    ...created.groups[0]!,
    chosenTitle: 'Cadastro na sprint',
    createdTask: { number: 64229, boardName: 'Sprint 161', projectName: '123' },
  };
  vi.mocked(api.taskPlanning).mockResolvedValue(created);
  vi.mocked(api.visibleTaskLinks).mockResolvedValue({ items: [] });
  await show(noChainTask);

  expect(container.querySelector('.planning__target--title')).toBeNull();
  expect(container.textContent).toContain('Criada como “Cadastro na sprint”');
});

test('a task no rule acts on looks as before: no Vai para, no foot, every pending step offers Criar', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  await show(specTask);

  expect(container.querySelector('h2')!.textContent).toBe('Tarefas encadeadas');
  expect(container.querySelector('.chain__hint')!.textContent).toBe('oferecidas ao entregar');
  expect(container.querySelector('.planning__target')).toBeNull();
  expect(container.querySelector('.chain__foot')).toBeNull();
  expect(steps().map((step) => step.hasCreate)).toEqual([true, true, true]);
});

// Owner, 2026-12-03: plain Tarefas seguintes get the same person picker, beside Criar.
test('a plain chain step gets a person beside its Criar', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  vi.mocked(api.setFollowupPlannedAssignee).mockResolvedValue(undefined);
  await show(specTask);

  await pickPerson('Revisar o código', 'Felipe Lima');

  expect(api.setFollowupPlannedAssignee).toHaveBeenCalledWith('f2', felipe.id);
});

test('a plain step shows its planned person; a created one shows its real assignees, no picker', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  const task = {
    ...specTask,
    chain: {
      isEnabled: true,
      main: null,
      followups: [
        {
          ...pendingStep('f1', WEB, 'Implementação Web', 1),
          task: {
            number: 64300,
            title: '[WEB] 64228 - 123',
            stageName: 'Fazendo',
            isDone: false,
            assignees: [rafael],
          },
        },
        {
          ...pendingStep('f2', REVIEW, 'Revisar o código', 2),
          plannedAssignee: { ...felipe, canUnassign: true },
        },
      ],
    },
  } as TaskResponse;
  await show(task);

  expect(steps()).toEqual([
    { head: '#64300 [WEB] 64228 - 123', sub: 'Implementação Web · Fazendo', hasCreate: false },
    {
      head: 'Revisar o código',
      sub: 'Ainda não criada · sem duração máxima · Felipe Lima',
      hasCreate: true,
    },
  ]);
  const items = container.querySelectorAll('.chain__item');
  expect(items[1]!.querySelector('.chain__person-button')).toBeNull();
  expect(items[1]!.querySelector('.chain__assignees li')!.getAttribute('title')).toBe(
    'Rafael Dias',
  );
  expect(items[2]!.querySelector('.chain__person-button .avatar')).not.toBeNull();
});

test('on a task a rule created, the main row says whose Planejamento gave its hours', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue({ ...noRule, plannedFrom: { taskNumber: 64000 } });
  await show(specTask);

  expect(container.querySelector('.chain__item .chain__sub')!.textContent).toBe(
    'Principal · do Planejamento de #64000',
  );
});

// Regression (hardening, 2026-12-07): the API gives no number or title for chain tasks the person
// does not see. The main task and a created step then say so, with no link and no Criar.
test('chain tasks out of sight show neither number nor link, and a created one offers no Criar', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  const followupTask = {
    ...specTask,
    number: 64300,
    chain: {
      isEnabled: true,
      main: null,
      isMainHidden: true,
      followups: [
        {
          ...pendingStep('f1', WEB, 'Implementação Web', 0),
          task: { number: 64300, title: 'Web', stageName: 'Fazendo', isDone: false, assignees: [] },
        },
        { ...pendingStep('f2', REVIEW, 'Revisar o código', 1), isTaskHidden: true },
      ],
    },
  } as TaskResponse;
  await show(followupTask);

  const main = container.querySelector('.chain__item')!;
  expect(main.querySelector('.chain__head')!.textContent).toBe('Tarefa que você não vê');
  expect(main.querySelector('.chain__sub')!.textContent).toBe('Principal');
  expect(main.querySelector('a')).toBeNull();
  expect(steps()).toEqual([
    { head: '#64300 Implementação Web esta tarefa', sub: expect.any(String), hasCreate: false },
    {
      head: 'Revisar o código',
      sub: 'Já criada, em um quadro que você não vê',
      hasCreate: false,
    },
  ]);
  expect(container.querySelector('.planning__target')).toBeNull();
});

// Per task (owner, 2026-12-10: "a per task option, set a stage ongoing and remove/add stage"): a
// ⋯ menu on each step still to be created (Contínua, Mover para cima/baixo, Remover etapa) and
// "+ Adicionar etapa" under the list, for this task only.
const stepMenu = (type: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="Opções de ${type}"]`);

/** Opens a step's ⋯ menu: each item's name and whether it may be picked. */
async function menuItems(type: string) {
  await click(stepMenu(type)!);
  return [...container.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].map((item) => ({
    name: item.firstChild!.textContent,
    disabled: item.disabled,
  }));
}

async function pickInMenu(type: string, name: string) {
  await click(stepMenu(type)!);
  const item = [...container.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find(
    (candidate) => candidate.textContent!.startsWith(name),
  )!;
  await click(item);
}

const addStep = () =>
  container.querySelector<HTMLButtonElement>(
    'button[aria-label="Adicionar uma etapa às tarefas encadeadas"]',
  );

function typesInCompany() {
  const type = (id: string, name: string, isHidden = false) => ({
    id,
    name,
    shortName: null,
    color: null,
    isChainable: true,
    isHidden,
  });
  vi.mocked(api.taskTypes).mockResolvedValue({
    items: [
      type(WEB, 'Implementação Web'),
      type(REVIEW, 'Revisar o código'),
      type(TEST_SIMPLE, 'Testar funcionalidade - simples'),
      type(TEST_MEDIUM, 'Testar funcionalidade - médio'),
      type('01JTYPE0000000000000DOC000', 'Documentação'),
      type('01JTYPE0000000000000OLD000', 'Arquivado', true),
    ],
  } as Awaited<ReturnType<typeof api.taskTypes>>);
}

test('each step a rule creates has a ⋯ menu; its own task only Contínua', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, null]));
  await show(noChainTask);

  expect(await menuItems('Implementação Web')).toEqual([{ name: 'Contínua', disabled: false }]);
  await click(stepMenu('Implementação Web')!);
  expect(await menuItems('Revisar o código')).toEqual([
    { name: 'Contínua', disabled: false },
    { name: 'Mover para cima', disabled: true },
    { name: 'Mover para baixo', disabled: false },
    { name: 'Remover etapa', disabled: false },
  ]);
});

// Removing a step takes off the person planned for it, so it follows the same `canUnassign` as the
// step's person picker; the server refuses it anyway (commands/chain-steps.ts).
test.each([
  { canUnassign: false, hint: 'Você não pode tirar a pessoa prevista' },
  { canUnassign: true, hint: undefined },
])('Remover etapa × taking its person off: allowed $canUnassign', async ({ canUnassign, hint }) => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  const followups = specTask.chain!.followups.map((followup) => ({
    ...followup,
    plannedAssignee: { ...rafael, canUnassign },
  }));
  await show({ ...specTask, chain: { ...specTask.chain!, followups } });

  const items = await menuItems('Implementação Web');

  expect(items.at(-1)).toEqual({ name: 'Remover etapa', disabled: !canUnassign });
  expect(container.querySelector('[role="menu"] .menu__hint')?.textContent).toBe(hint);
});

// The same for a step a rule will create: left out, its person is never assigned
// (commands/planned-steps.ts).
test.each([
  { canUnassign: false, hint: 'Você não pode tirar a pessoa prevista' },
  { canUnassign: true, hint: undefined },
])(
  'Remover etapa of a rule’s step × taking its person off: allowed $canUnassign',
  async ({ canUnassign, hint }) => {
    const planning = planningWith([600, 90, 30]);
    planning.groups[0]!.rows[1]!.plannedAssignee = { ...rafael, canUnassign };
    vi.mocked(api.taskPlanning).mockResolvedValue(planning);
    await show(noChainTask);

    const items = await menuItems('Revisar o código');

    expect(items.at(-1)).toEqual({ name: 'Remover etapa', disabled: !canUnassign });
    expect(container.querySelector('[role="menu"] .menu__hint')?.textContent).toBe(hint);
  },
);

test('Remover etapa leaves the step out of what the rule creates for this task', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, null]));
  vi.mocked(api.setPlannedSteps).mockResolvedValue(planningWith([600, 90, null]));
  await show(noChainTask);

  await pickInMenu('Revisar o código', 'Remover etapa');
  expect(api.setPlannedSteps).toHaveBeenCalledWith(64233, 'r1', [TEST_SIMPLE]);
});

test('Contínua: the step has no hours, and it no longer lacks its estimate', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, null]));
  const ongoing = planningWith([600, 90, null]);
  ongoing.groups[0]!.rows[2] = { ...ongoing.groups[0]!.rows[2]!, isOngoing: true };
  vi.mocked(api.setPlannedOngoing).mockResolvedValue(ongoing);
  await show(noChainTask);

  await pickInMenu('Testar funcionalidade - simples', 'Contínua');
  expect(api.setPlannedOngoing).toHaveBeenCalledWith(64233, TEST_SIMPLE, true);
  expect(hours('Testar funcionalidade - simples')).toBeNull();
  expect(
    container.querySelectorAll('.chain__item')[3]!.querySelector('.chain__ongoing')!.textContent,
  ).toBe('contínua');
  expect(container.querySelector('.planning__missing')).toBeNull();
});

test('the task’s own chain: a step moves down, and a type is added at the end', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  vi.mocked(api.setChainSteps).mockResolvedValue(undefined);
  typesInCompany();
  await show(specTask);

  expect((await menuItems('Implementação Web')).map((item) => item.name)).toEqual([
    'Contínua',
    'Mover para cima',
    'Mover para baixo',
    'Remover etapa',
  ]);
  await click(stepMenu('Implementação Web')!);
  await pickInMenu('Implementação Web', 'Mover para baixo');
  expect(api.setChainSteps).toHaveBeenLastCalledWith(64228, [
    { typeId: REVIEW, isOngoing: false },
    { typeId: WEB, isOngoing: false },
    { typeId: TEST_MEDIUM, isOngoing: false },
  ]);

  await click(addStep()!);
  const offered = [...container.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  // Not the types the chain has, nor a hidden one; by name.
  expect(offered).toEqual(['Documentação', 'Testar funcionalidade - simples']);
  await click(
    [...container.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === 'Documentação',
    )!,
  );
  expect(api.setChainSteps).toHaveBeenLastCalledWith(64228, [
    { typeId: WEB, isOngoing: false },
    { typeId: REVIEW, isOngoing: false },
    { typeId: TEST_MEDIUM, isOngoing: false },
    { typeId: '01JTYPE0000000000000DOC000', isOngoing: false },
  ]);
});

test('on a task a rule acts on, a step is added to what the rule creates', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, null]));
  vi.mocked(api.setPlannedSteps).mockResolvedValue(planningWith([600, 90, null]));
  typesInCompany();
  await show(noChainTask);

  await click(addStep()!);
  const offered = [...container.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  expect(offered).toEqual(['Documentação', 'Testar funcionalidade - médio']);
  await click(
    [...container.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === 'Documentação',
    )!,
  );
  expect(api.setPlannedSteps).toHaveBeenCalledWith(64233, 'r1', [
    REVIEW,
    TEST_SIMPLE,
    '01JTYPE0000000000000DOC000',
  ]);
});

test('whoever may not change the chain sees no ⋯ menu and no Adicionar etapa', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue({
    ...planningWith([600, 90, null]),
    canEdit: false,
  });
  typesInCompany();
  await show({ ...noChainTask, canEdit: false });
  expect(container.querySelector('.chain__step-menu-button')).toBeNull();
  expect(addStep()).toBeNull();

  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  await show({ ...specTask, canEdit: false });
  expect(container.querySelector('.chain__step-menu-button')).toBeNull();
  expect(addStep()).toBeNull();
});

test('once the rule has created its task, its steps are a record: no menu, nothing to add', async () => {
  const done = planningWith([600, 90, 30]);
  done.groups[0] = {
    ...done.groups[0]!,
    createdTask: { number: 64300, boardName: 'Sprint 161', projectName: '123' },
  };
  vi.mocked(api.taskPlanning).mockResolvedValue(done);
  typesInCompany();
  await show(noChainTask);
  expect(container.querySelector('.chain__step-menu-button')).toBeNull();
  expect(addStep()).toBeNull();
});

// Owner report 2026-12-10: the ⋯ menu "doesn't look quite right". As the prototype's menus: one
// line per item, Contínua's meaning on its right ("sem horas", a check once it is on).
test('Contínua is one line: "sem horas" on its right, a check once the step is Contínua', async () => {
  const ongoing = planningWith([600, 90, null]);
  ongoing.groups[0]!.rows[2] = { ...ongoing.groups[0]!.rows[2]!, isOngoing: true };
  vi.mocked(api.taskPlanning).mockResolvedValue(ongoing);
  await show(noChainTask);

  await click(stepMenu('Revisar o código')!);
  const off = container.querySelector('[role="menuitemcheckbox"]')!;
  expect(off.getAttribute('aria-checked')).toBe('false');
  expect(off.querySelector('.chain__ongoing-mark')!.textContent).toBe('sem horas');
  expect(off.querySelector('.menu__hint')).toBeNull();
  await click(stepMenu('Revisar o código')!);

  await click(stepMenu('Testar funcionalidade - simples')!);
  const on = container.querySelector('[role="menuitemcheckbox"]')!;
  expect(on.getAttribute('aria-checked')).toBe('true');
  expect(on.querySelector('.chain__ongoing-mark svg')).not.toBeNull();
});

// Owner, 2026-12-10: "a toggle right there to enable or disable the generation of the nested tasks
// in 1 command, default is on, when off = doesn't create the chain tasks".
const chainSwitch = () =>
  container.querySelector<HTMLInputElement>(
    'input[role="switch"][aria-label="Tarefas encadeadas ligadas"]',
  );

test('the heading ends with the chain’s switch, on; turning it off sends one request', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  vi.mocked(api.setChainEnabled).mockResolvedValue(undefined);
  await show(specTask);

  const heading = container.querySelector('.chain__top')!;
  expect(heading.querySelector('input[role="switch"]')).toBe(chainSwitch());
  expect(chainSwitch()!.checked).toBe(true);
  await click(chainSwitch()!);

  expect(api.setChainEnabled).toHaveBeenCalledTimes(1);
  expect(api.setChainEnabled).toHaveBeenCalledWith(64228, false);
});

// Owner, 2026-12-10: the heading looked "like a mess": the hint wrapped beside the title and the
// switch always read "Ligadas". Now the heading is the title and the switch alone; what the chain
// does, or that it is off, is the one line under it.
test('the heading is the title and a switch without words; the line under it says what it does', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  await show(specTask);

  const top = container.querySelector('.chain__top')!;
  expect(top.querySelector('h2')!.textContent).toBe('Tarefas encadeadas');
  expect(top.querySelector('.toggle__text')).toBeNull();
  expect(container.querySelector('.chain__hint')!.textContent).toBe('oferecidas ao entregar');
});

// Owner, 2026-12-10: a task whose type has no chain showed four lines saying there was nothing.
// It is one quiet line now, the way to add a first step; the full block comes with that step.
test('a task with no chain is one line, + Adicionar tarefa encadeada, without title or switch', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  typesInCompany();
  await show(noChainTask);

  const block = container.querySelector('section[aria-label="Tarefas encadeadas"]')!;
  expect(block.querySelector('h2')).toBeNull();
  expect(block.querySelector('.chain__hint')).toBeNull();
  expect(chainSwitch()).toBeNull();
  expect(block.textContent).not.toContain('Nenhuma tarefa encadeada.');
  expect(addStep()!.textContent).toBe('Adicionar tarefa encadeada');
});

test('someone who may not edit a task with no chain sees nothing of it', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  typesInCompany();
  await show({ ...noChainTask, canEdit: false });

  expect(container.querySelector('.chain')).toBeNull();
});

test('a task with no steps but switched off keeps the switch, to turn it on again', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  await show({ ...noChainTask, chain: { ...noChainTask.chain, isEnabled: false } });

  expect(chainSwitch()!.checked).toBe(false);
});

test('switched off, the steps are greyed out and out of reach, and the line under the title says why', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(planningWith([600, 90, null]));
  await show({ ...specTask, chain: { ...specTask.chain, isEnabled: false } });

  expect(chainSwitch()!.checked).toBe(false);
  expect(container.querySelector('.chain')!.classList).toContain('chain--off');
  const steps = container.querySelector('.chain__content')!;
  expect(steps.hasAttribute('inert')).toBe(true);
  expect(steps.contains(chainSwitch())).toBe(false);
  expect(container.querySelector('.chain__hint')!.textContent).toBe(
    'Desligadas: entregar esta tarefa não oferece nem cria as seguintes.',
  );
  expect(container.querySelector('.chain__off')).toBeNull();
});

test('whoever may not edit the task sees the switch but may not turn it', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  await show({ ...specTask, canEdit: false });

  expect(chainSwitch()!.disabled).toBe(true);
});

test('a follow-up task has no switch: off on its main task, it says so', async () => {
  vi.mocked(api.taskPlanning).mockResolvedValue(noRule);
  const followupTask = {
    ...specTask,
    number: 64300,
    chain: {
      main: { number: 64228, title: '123', stageName: 'Entregue', isDone: true, assignees: [] },
      followups: specTask.chain.followups,
      isEnabled: false,
    },
  } as TaskResponse;
  await show(followupTask);

  expect(chainSwitch()).toBeNull();
  expect(container.querySelector('.chain__hint')!.textContent).toBe(
    'Desligadas na tarefa principal: entregar não oferece nem cria as seguintes.',
  );
});

// Owner, 2026-12-10: a rule asks the person who moved the task into its column first; after
// "Agora não" the task's Tarefas encadeadas keep a Criar until someone says it.
test('a rule waiting for Criar says so, and Criar runs it', async () => {
  const waiting = planningWith([600, 90, null]);
  waiting.groups[0] = { ...waiting.groups[0]!, isAwaitingCreation: true };
  vi.mocked(api.taskPlanning).mockResolvedValue(waiting);
  vi.mocked(api.createRuleTasks).mockResolvedValue({
    outcome: 'created',
    createdTaskNumber: 64300,
    skipReason: null,
  });
  await show(noChainTask);

  expect(container.querySelector('.chain__waiting')!.textContent).toContain(
    'A regra espera o Criar para fazer as tarefas em Sprint 161.',
  );
  await click(container.querySelector('button[aria-label="Criar as tarefas em Sprint 161"]')!);

  expect(api.createRuleTasks).toHaveBeenCalledWith(64233, 'r1');
});

test('whoever may not edit the task reads that the rule waits, without Criar', async () => {
  const waiting = planningWith([600, 90, null]);
  waiting.groups[0] = { ...waiting.groups[0]!, isAwaitingCreation: true };
  vi.mocked(api.taskPlanning).mockResolvedValue({ ...waiting, canEdit: false });
  await show({ ...noChainTask, canEdit: false });

  expect(container.querySelector('.chain__waiting')).not.toBeNull();
  expect(container.querySelector('button[aria-label="Criar as tarefas em Sprint 161"]')).toBeNull();
});
