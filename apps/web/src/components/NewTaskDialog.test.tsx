// @vitest-environment happy-dom
// The new-task form built around the board's automations (docs/design/new-task/new-task.html,
// approved by the owner 2026-12-04): before a type, Fluxo asks "Qual o trabalho?" and lists the
// board's types with the path each follows; picking one shows the chain as numbered steps, this
// task first, each with its person and hours, and the hours Capacidade will count. Requests are
// mocked; nothing reaches the network.
import type {
  BoardAutomationResponse,
  BoardDetailResponse,
  BoardListItemResponse,
  ChainRuleResponse,
  TaskTypeResponse,
  TaskWriteResponse,
  UserResponse,
} from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, type Me } from '../api.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { NewTaskDialog } from './NewTaskDialog.js';

vi.mock('../api.js', () => ({
  ApiError: class ApiError extends Error {},
  api: {
    taskTypes: vi.fn(),
    chainRules: vi.fn(),
    boardAutomations: vi.fn(),
    boards: vi.fn(),
    board: vi.fn(),
    boardPeople: vi.fn(),
    users: vi.fn(),
    me: vi.fn(),
    projects: vi.fn(),
    clients: vi.fn(),
    tags: vi.fn(),
    followablePeople: vi.fn(),
    createTask: vi.fn(),
    setTaskTags: vi.fn(),
    addTaskFollower: vi.fn(),
    uploadAttachment: vi.fn(),
    updateTask: vi.fn(),
    task: vi.fn(),
  },
}));

const SPRINT = '01JBOARD000000000000SPR161';
const BACKLOG = '01JSTAGE0000000000BACKLOG0';
const DOING = '01JSTAGE00000000000DOING00';
const ana = { id: '01JUSER000000000000000ANA0', name: 'Ana Souza' };
const rafael = { id: '01JUSER0000000000000RAFAEL', name: 'Rafael Dias' };

function type(id: string, name: string, changes: Partial<TaskTypeResponse> = {}): TaskTypeResponse {
  return {
    id,
    name,
    shortName: null,
    color: null,
    isChainable: true,
    isHidden: false,
    standardEffortMinutes: null,
    workKind: null,
    ...changes,
  };
}

const types = [
  type('01JTYPE0000000000000000WEB', 'Implementação Web', { standardEffortMinutes: 480 }),
  type('01JTYPE00000000000000REVIEW', 'Revisar o código', { workKind: 'review' }),
  type('01JTYPE0000000000000TESTING', 'Testar funcionalidade', { workKind: 'test' }),
  type('01JTYPE0000000000000MEETING', 'Reunião'),
  type('01JTYPE00000000000000000SPEC', 'Especificação'),
];
const [web, review, testing, , spec] = types as [
  TaskTypeResponse,
  TaskTypeResponse,
  TaskTypeResponse,
  TaskTypeResponse,
  TaskTypeResponse,
];

const rules: ChainRuleResponse[] = [
  {
    triggerTypeId: web.id,
    triggerTypeName: web.name,
    followups: [
      {
        typeId: review.id,
        typeName: review.name,
        shortName: 'REVISÃO',
        workKind: null,
        maxDurationMinutes: 60,
      },
      {
        typeId: testing.id,
        typeName: testing.name,
        shortName: 'TESTE',
        workKind: null,
        maxDurationMinutes: null,
      },
    ],
  },
];

const specRule = {
  id: 'rule-spec',
  boardId: SPRINT,
  name: 'Especificação pronta',
  isEnabled: true,
  triggerStageId: DOING,
  taskTypeId: spec.id,
  targetMode: 'current_sprint',
  targetNameStem: 'Sprint',
  targetBoardId: null,
  createdTypeId: web.id,
  missingEstimatePolicy: 'create_and_warn',
  targetToday: { id: 'b162', name: 'Sprint 162', sprintStartsOn: null, sprintEndsOn: null },
  rows: [{ typeId: web.id, typeName: web.name, role: 'created' }],
} as unknown as BoardAutomationResponse;

const board = {
  id: SPRINT,
  name: 'Sprint 161',
  isSprint: true,
  isLocked: false,
  teamIds: [],
  stages: [
    { id: BACKLOG, name: 'Backlog', isFixed: true },
    { id: DOING, name: 'Em andamento', isFixed: false },
  ],
  members: [],
  allowedBoardActions: ['boards.manage_rules'],
} as unknown as BoardDetailResponse;

const portal = { id: 'project-portal', name: 'Portal', clientId: 'client-1', isClosed: false };

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let onCreated: ReturnType<typeof vi.fn<(task: TaskWriteResponse) => void>>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom has no top layer: a modal dialog only needs to be open.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  vi.mocked(api.taskTypes).mockResolvedValue({ items: types } as never);
  vi.mocked(api.chainRules).mockResolvedValue(rules);
  vi.mocked(api.boardAutomations).mockResolvedValue([specRule]);
  vi.mocked(api.boards).mockResolvedValue([
    { id: SPRINT, name: 'Sprint 161', acceptsNewTasks: true },
  ] as BoardListItemResponse[]);
  vi.mocked(api.board).mockResolvedValue(board);
  vi.mocked(api.boardPeople).mockResolvedValue({
    userIds: [ana.id, rafael.id],
    people: [ana, rafael].map(({ id }) => ({ id, assignable: true })),
  });
  vi.mocked(api.users).mockResolvedValue([
    { ...ana, isActive: true },
    { ...rafael, isActive: true },
  ] as UserResponse[]);
  vi.mocked(api.me).mockResolvedValue({
    id: rafael.id,
    name: rafael.name,
    profile: { permissions: ['tasks.create', 'tasks.assign'], reaches: {} },
  } as never);
  vi.mocked(api.projects).mockResolvedValue([portal] as never);
  vi.mocked(api.clients).mockResolvedValue([]);
  vi.mocked(api.tags).mockResolvedValue([]);
  vi.mocked(api.followablePeople).mockResolvedValue([ana, rafael] as never);
  vi.mocked(api.createTask).mockResolvedValue({
    number: 64001,
    boardId: SPRINT,
  } as TaskWriteResponse);
  vi.mocked(api.addTaskFollower).mockResolvedValue({} as never);
  onCreated = vi.fn<(task: TaskWriteResponse) => void>();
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
  for (let round = 0; round < 3; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function open(stageId?: string, assigneeIds?: string[]) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <NewTaskDialog
          preset={{
            boardId: SPRINT,
            ...(stageId ? { stageId } : {}),
            ...(assigneeIds ? { assigneeIds } : {}),
          }}
          onClose={() => {}}
          onCreated={onCreated}
        />
      </QueryClientProvider>,
    );
  });
  await settle();
}

const byLabel = <T extends Element = HTMLElement>(label: string) =>
  container.querySelector<T & HTMLElement>(`[aria-label="${label}"]`)!;

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await settle();
}

async function type_(box: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}

async function press(element: Element, key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  });
  await settle();
}

/** The type choices as the list reads them: name, how many steps, the path. */
const typeChoices = () =>
  [...container.querySelectorAll('[role="option"]')].map((option) => option.textContent);

/** Each step of the thread: its number, name and when it is created. */
const steps = () =>
  [...container.querySelectorAll('.flow-step')].map((step) => ({
    number: step.querySelector('.flow-step__node')!.textContent,
    name: step.querySelector('.flow-step__name')!.textContent,
    when: step.querySelector('.flow-step__when')!.textContent,
  }));

async function chooseType(name: string) {
  const search = byLabel<HTMLInputElement>('Buscar tipo');
  await type_(search, name);
  await press(search, 'Enter');
}

async function chooseProject(name: string) {
  await click(container.querySelector('.new-task-field--project')!);
  const option = [...document.querySelectorAll('[role="option"]')].find(
    (each) => each.textContent === name,
  )!;
  await click(option);
}

const projectMessage = () => container.querySelector('.new-task__missing')?.textContent;

/** The header's four fields in order, as they read, each with its full name for the pointer. */
const headerFields = () =>
  [...container.querySelectorAll('.new-task__fields [role="combobox"]')].map((field) => ({
    text: field.textContent,
    hover: field.querySelector('.search-picker__value')!.getAttribute('title'),
  }));

/** "Criar a partir desta": the form filled from task #7, titled "Cadastro de descontos". */
async function openFromTask() {
  vi.mocked(api.task).mockResolvedValue({
    number: 7,
    boardId: SPRINT,
    title: 'Cadastro de descontos',
    typeId: web.id,
    projectId: portal.id,
    description: null,
    assignees: [],
    tags: [],
  } as never);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <NewTaskDialog prefillFrom={7} onClose={() => {}} onCreated={onCreated} />
      </QueryClientProvider>,
    );
  });
  await settle();
}

test('the header names the form, then board, column, type and project in four like fields', async () => {
  await open(DOING);

  expect(container.querySelector('.new-task__heading')!.textContent).toBe('Nova tarefa');
  expect(container.querySelector('dialog')!.getAttribute('aria-label')).toBe('Nova tarefa');
  // The names are read whole on hover when the field is too short for them; a placeholder is not.
  expect(headerFields()).toEqual([
    { text: 'Sprint 161', hover: 'Sprint 161' },
    { text: 'Em andamento', hover: 'Em andamento' },
    { text: 'Escolha o tipo', hover: null },
    { text: 'Escolha o projeto', hover: null },
  ]);
});

// The owner asked for the titles after seeing the fields without them (2026-12-11).
test('each field of the header has its title written above it', async () => {
  await open(DOING);

  const titles = [...container.querySelectorAll('.new-task__field')].map(
    (field) => field.firstElementChild!,
  );
  expect(titles.map((title) => title.textContent)).toEqual(['Quadro', 'Etapa', 'Tipo', 'Projeto']);
  expect(titles.map((title) => title.className)).toEqual(Array(4).fill('new-task__field-title'));
});

test('"Criar a partir desta" says in the header which task it starts from', async () => {
  await openFromTask();

  expect(container.querySelector('.new-task__heading')!.textContent).toBe(
    'Nova tarefa a partir da #7',
  );
  expect(headerFields().map((field) => field.text)).toEqual([
    'Sprint 161',
    'Backlog',
    'Implementação Web',
    'Portal',
  ]);
});

// The owner cloned a task with a tag and found no × to take the tag off (2026-12-21).
test('a tag that comes filled in has a × that takes it off the new task (regression)', async () => {
  const tag = { id: 'tag-review', name: 'revisão final', color: null, isArchived: false };
  vi.mocked(api.tags).mockResolvedValue([tag] as never);
  vi.mocked(api.task).mockResolvedValue({
    number: 7,
    boardId: SPRINT,
    title: 'Cadastro de descontos',
    typeId: web.id,
    projectId: portal.id,
    description: null,
    assignees: [],
    tags: [tag],
  } as never);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <NewTaskDialog prefillFrom={7} onClose={() => {}} onCreated={onCreated} />
      </QueryClientProvider>,
    );
  });
  await settle();
  expect(container.querySelector('.new-task-chip--tag')!.textContent).toBe('revisão final');

  await click(byLabel('Remover a etiqueta revisão final'));

  expect(container.querySelector('.new-task-chip--tag')).toBeNull();
});

// The owner cloned a task and the cursor waited at the end of its long title (2026-12-11).
test('a title that comes filled in gets the cursor at its start, with nothing selected (regression)', async () => {
  await openFromTask();

  const title = byLabel<HTMLInputElement>('Título da tarefa');
  expect(title.value).toBe('Cadastro de descontos');
  expect(document.activeElement).toBe(title);
  expect([title.selectionStart, title.selectionEnd]).toEqual([0, 0]);
});

test('a new task opens with the cursor in its empty title', async () => {
  await open();

  const title = byLabel<HTMLInputElement>('Título da tarefa');
  expect(title.value).toBe('');
  expect(document.activeElement).toBe(title);
});

test('before a type, Fluxo asks for the work and lists each type with the path it follows', async () => {
  await open();

  expect(container.querySelector('.flow h3')!.textContent).toBe('Qual o trabalho?');
  expect(typeChoices()).toEqual([
    'Implementação Web3 passosImplementação WebRevisar o códigoTestar funcionalidade',
    'Especificaçãocria em outro quadroEspecificaçãoImplementação Web em Sprint 162',
    'Revisar o códigosó esta tarefa',
    'Testar funcionalidadesó esta tarefa',
    'Reuniãosó esta tarefa',
  ]);
});

test('the type is chosen by keyboard: a search narrows the list, ↓ and Enter pick', async () => {
  await open();
  const search = byLabel<HTMLInputElement>('Buscar tipo');

  await type_(search, 'r');
  await press(search, 'ArrowDown');
  expect(container.querySelector('[role="option"][data-highlighted]')!.textContent).toMatch(
    /^Testar funcionalidade/,
  );
  await press(search, 'Enter');

  expect(container.querySelector('.flow h3')!.textContent).toBe('Fluxo');
  expect(steps()[0]).toEqual({ number: '1', name: 'Esta tarefa', when: 'nasce agora' });
});

test('picking a type fills this task’s hours from its standard effort', async () => {
  await open();
  await chooseType('Implementação');

  expect(byLabel<HTMLInputElement>('Estimativa').value).toBe('8:00');
});

test('the task follows the automation, each step with its person and hours, until it is turned off', async () => {
  await open();
  await chooseType('Implementação');
  const followsRule = byLabel('Seguir a automação');
  expect(followsRule.getAttribute('aria-checked')).toBe('true');

  expect(steps()).toEqual([
    { number: '1', name: 'Esta tarefa', when: 'nasce agora' },
    { number: '2', name: 'Revisar o código', when: 'depois do 1' },
    { number: '3', name: 'Testar funcionalidade', when: 'depois do 2' },
  ]);
  expect(byLabel<HTMLInputElement>('Horas de Revisar o código').value).toBe('1:00');
  expect(byLabel('Quem faz Revisar o código: ninguém ainda')).not.toBeNull();

  await click(followsRule);

  expect(steps()).toHaveLength(1);
});

test('the summary shows what Capacidade counts: now, the steps before they exist, test apart', async () => {
  await open();
  await chooseType('Implementação');
  await type_(byLabel<HTMLInputElement>('Horas de Testar funcionalidade'), '2:00');

  expect(container.querySelector('.flow-total')!.textContent).toBe(
    'Nesta sprint agora8hNos passos seguintes1hÀ parte (teste)2h',
  );
});

test('a step without an estimate is named in a warning', async () => {
  await open();
  await chooseType('Implementação');

  expect(container.querySelector('.flow-total__warning')!.textContent).toBe(
    'Falta a estimativa do passo 3.',
  );
});

test('a type whose rule creates on another board shows those tasks, made later from Planejamento', async () => {
  await open();
  await chooseType('Especificação');

  expect(steps()).toEqual([
    { number: '1', name: 'Esta tarefa', when: 'nasce agora' },
    { number: '2', name: 'Implementação Web', when: 'em Sprint 162' },
  ]);
  expect(container.querySelector('.flow-step--other-board .flow-step__sub')!.textContent).toBe(
    'Criada quando esta tarefa chegar em Em andamento. Pessoa e horas ficam no Planejamento da tarefa.',
  );
});

// Ana may assign only herself; the form must not start with someone the server would refuse.
test('the form starts only with the people one may assign', async () => {
  vi.mocked(api.me).mockResolvedValue({
    id: ana.id,
    name: ana.name,
    profile: {
      isAdministrator: false,
      permissions: ['tasks.create', 'tasks.assign'],
      reaches: { 'tasks.assign': 'own' },
    },
  } as never);
  vi.mocked(api.boardPeople).mockResolvedValue({
    userIds: [ana.id, rafael.id],
    people: [
      { id: ana.id, assignable: true },
      { id: rafael.id, assignable: false },
    ],
  });
  await open(undefined, [rafael.id, ana.id]);

  await chooseType('Implementação');
  const alocados = container.querySelector('.assignees-field')!;
  expect(alocados.textContent).toContain('Você');
  expect(alocados.textContent).not.toContain('Rafael');
});

// With Atribuir tarefas off the server refuses a new task that names anybody, and the form has no
// way to take a person off: whoever it already had must leave it, and what it sends.
describe('with Atribuir tarefas off', () => {
  const meWith = (permissions: string[]) =>
    ({
      id: rafael.id,
      name: rafael.name,
      profile: { isAdministrator: false, permissions, reaches: {} },
    }) as unknown as Me;

  async function render(dialog: ReactNode) {
    await act(async () => {
      root.render(<QueryClientProvider client={client}>{dialog}</QueryClientProvider>);
    });
    await settle();
  }

  const createButton = () =>
    [...container.querySelectorAll('button')].find((each) => each.textContent === 'Criar tarefa')!;
  const bodySent = () => vi.mocked(api.createTask).mock.calls[0]![0];

  test('a form opened with a person and no board creates the task without them', async () => {
    vi.mocked(api.me).mockResolvedValue(meWith(['tasks.create']));
    await render(
      <NewTaskDialog
        preset={{ boardId: null, assigneeIds: [ana.id] }}
        onClose={() => {}}
        onCreated={onCreated}
      />,
    );
    await click(container.querySelector('.new-task__fields button')!);
    const sprint = [...document.querySelectorAll('[role="option"]')].find((option) =>
      option.textContent?.includes('Sprint 161'),
    )!;
    await click(sprint);
    await type_(byLabel<HTMLInputElement>('Título da tarefa'), 'Cadastro de descontos');
    await chooseType('Reunião');
    await chooseProject('Portal');

    expect(container.querySelector('.assignees-field')!.textContent).not.toContain('Ana');
    await click(createButton());
    expect(bodySent()).toMatchObject({ boardId: SPRINT, assigneeIds: [] });
  });

  test('the switch going off while the form is open takes the people out, the steps’ too', async () => {
    vi.mocked(api.me).mockResolvedValue(meWith(['tasks.create', 'tasks.assign']));
    await open(undefined, [ana.id]);
    await type_(byLabel<HTMLInputElement>('Título da tarefa'), 'Cadastro de descontos');
    await chooseType('Implementação');
    await chooseProject('Portal');
    await click(byLabel('Quem faz Revisar o código: ninguém ainda'));
    const anaOption = [...container.querySelectorAll('.flow-person__menu label')].find((label) =>
      label.textContent?.endsWith(ana.name),
    )!;
    await click(anaOption.querySelector('input')!);
    expect(container.querySelector('.flow')!.textContent).toContain('Ana');

    // What a `permissions_changed` refresh writes (permissions/refresh.ts).
    await act(async () => {
      client.setQueryData(keys.me, meWith(['tasks.create']));
    });
    await settle();

    expect(container.querySelector('.flow')!.textContent).not.toContain('Ana');
    await click(createButton());
    expect(bodySent()).toMatchObject({
      title: 'Cadastro de descontos',
      assigneeIds: [],
      followupDetails: [
        { typeId: review.id, maxDurationMinutes: 60 },
        { typeId: testing.id, maxDurationMinutes: null },
      ],
    });
    expect(JSON.stringify(bodySent())).not.toContain(ana.id);
  });

  test('"Criar a partir desta" starts without the people of the task it copies', async () => {
    vi.mocked(api.me).mockResolvedValue(meWith(['tasks.create']));
    // The server's answer for a board whose people cannot be read: nobody is known to be refused.
    vi.mocked(api.boardPeople).mockRejectedValue(new Error('not_found'));
    vi.mocked(api.task).mockResolvedValue({
      number: 7,
      boardId: SPRINT,
      title: 'Cadastro de descontos',
      typeId: web.id,
      projectId: portal.id,
      description: null,
      assignees: [ana],
      tags: [],
    } as never);
    await render(<NewTaskDialog prefillFrom={7} onClose={() => {}} onCreated={onCreated} />);

    expect(container.querySelector('.assignees-field')!.textContent).not.toContain('Ana');
    await click(createButton());
    expect(bodySent()).toMatchObject({ createdFromNumber: 7, assigneeIds: [] });
  });
});

// Opening Alocados reads the board's people; the form waits for them only before it shows.
test('reading the board’s people keeps the form as it was filled', async () => {
  let answer = () => {};
  vi.mocked(api.boardPeople).mockReturnValue(
    new Promise((resolve) => {
      answer = () => resolve({ userIds: [ana.id], people: [{ id: ana.id, assignable: true }] });
    }),
  );
  await open();
  await chooseType('Implementação');

  await click(container.querySelector('.assignees-field__button')!);
  expect(container.querySelector('.assignees-field__popover')).not.toBeNull();
  answer();
  await settle();

  expect(container.querySelector('.assignees-field__popover')!.textContent).toContain('Ana Souza');
});

// A click outside must not throw a filled form away, whichever of its steps is showing.
test('the form says it is unsaved once something is filled in', async () => {
  await open(DOING);
  const form = container.querySelector('form')!;
  expect(form.getAttribute('data-unsaved')).toBe('false');

  await chooseType('Reunião');

  expect(form.getAttribute('data-unsaved')).toBe('true');
});

test('Criar tarefa waits for a title and a type', async () => {
  await open();
  const create = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Criar tarefa',
  )!;
  expect(create.disabled).toBe(true);

  await type_(byLabel<HTMLInputElement>('Título da tarefa'), 'Cadastro de descontos');
  expect(create.disabled).toBe(true);
  await chooseType('Reunião');
  expect(create.disabled).toBe(false);
});

test('Ctrl+Enter creates the task with each step’s person and hours, then adds its followers', async () => {
  await open();
  const title = byLabel<HTMLInputElement>('Título da tarefa');
  await type_(title, 'Cadastro de descontos');
  await chooseType('Implementação');
  await click(byLabel('Quem faz Revisar o código: ninguém ainda'));
  const anaOption = [...container.querySelectorAll('.flow-person__menu label')].find((label) =>
    label.textContent?.endsWith(ana.name),
  )!;
  await click(anaOption.querySelector('input')!);
  await click(byLabel('Seguidor'));
  const followAna = [...container.querySelectorAll('.new-task-followers label')].find((label) =>
    label.textContent?.endsWith(ana.name),
  )!;
  await click(followAna.querySelector('input')!);

  await chooseProject('Portal');

  await press(title, 'Enter', { ctrlKey: true });

  expect(api.createTask).toHaveBeenCalledWith(
    expect.objectContaining({
      boardId: SPRINT,
      projectId: portal.id,
      title: 'Cadastro de descontos',
      typeId: web.id,
      estimateMinutes: 480,
      applyChainRule: true,
      followupDetails: [
        { typeId: review.id, maxDurationMinutes: 60, plannedAssigneeId: ana.id },
        { typeId: testing.id, maxDurationMinutes: null },
      ],
    }),
  );
  expect(api.addTaskFollower).toHaveBeenCalledWith(64001, ana.id);
  expect(onCreated).toHaveBeenCalled();
});

test('the project field has no "no project" choice and no × to clear it', async () => {
  await open();
  const field = container.querySelector('.new-task-field--project')!;
  expect(field.hasAttribute('data-empty')).toBe(true);
  expect(field.textContent).toBe('Escolha o projeto');

  await chooseProject('Portal');

  expect(field.textContent).toBe('Portal');
  expect(container.querySelector('[aria-label="Limpar o projeto"]')).toBeNull();
  const options = [...document.querySelectorAll('[role="option"]')].map((each) => each.textContent);
  expect(options).not.toContain('Sem projeto');
});

test('Criar tarefa and Ctrl+Enter refuse a task without a project, and say so under its field', async () => {
  await open();
  const title = byLabel<HTMLInputElement>('Título da tarefa');
  await type_(title, 'Cadastro de descontos');
  await chooseType('Reunião');
  const create = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Criar tarefa',
  )!;

  await click(create);
  await press(title, 'Enter', { ctrlKey: true });

  expect(api.createTask).not.toHaveBeenCalled();
  expect(projectMessage()).toBe('Escolha o projeto da tarefa para criá-la.');

  await chooseProject('Portal');
  expect(projectMessage()).toBeUndefined();
  await click(create);
  expect(api.createTask).toHaveBeenCalledWith(expect.objectContaining({ projectId: portal.id }));
});
