// @vitest-environment happy-dom
// Who the pickers offer (Atribuir tarefas at its reach): the people the server marks `assignable`
// on the board, never the rest, though someone already there stays in sight. The task's Alocados,
// the bulk and new-task list, and the person planned for a step all follow it. Whether someone
// already there may be taken off comes with them (`canUnassign`), never from who the board offers.
import type {
  PermissionKey,
  PermissionReach,
  RemovablePersonResponse,
  TaskResponse,
  UserResponse,
} from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import { AssigneesField } from '../components/AssigneesField.js';
import { NewTaskStepPerson } from '../components/NewTaskStepPerson.js';
import { PeopleChecklist } from '../components/PeopleChecklist.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { AssigneesPicker } from './AssigneesPicker.js';
import { PlannedPersonPicker } from './PlannedPersonPicker.js';

vi.mock('../capacity/AssigneeCapacity.js', () => ({ AssigneeCapacity: () => null }));

const BOARD = 'board-1';
const ana = { id: 'ana', name: 'Ana Prado', isActive: true } as UserResponse;
/** Deactivated: the board offers them to nobody. */
const bruno = { id: 'bruno', name: 'Bruno Lima', isActive: false } as UserResponse;
const carla = { id: 'carla', name: 'Carla Dias', isActive: true } as UserResponse;

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.restoreAllMocks();
});

/**
 * Shows `children` to Ana, whose Atribuir reaches `reach` (null: it is off). Bruno is not among the
 * board's people; those can also still be loading, or have failed to load.
 */
function show(
  children: ReactNode,
  reach: PermissionReach | null,
  boardPeople: 'loaded' | 'loading' | 'failed' = 'loaded',
) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const permissions: PermissionKey[] = reach === null ? [] : ['tasks.assign'];
  const reaches = reach === null ? {} : { 'tasks.assign': reach };
  client.setQueryData(keys.me, {
    id: 'ana',
    profile: { isAdministrator: false, permissions, reaches },
  } as never);
  client.setQueryData(keys.users, [ana, bruno, carla]);
  if (boardPeople === 'loaded') {
    client.setQueryData(keys.boardPeople(BOARD), {
      userIds: [ana.id, carla.id],
      people: [
        { id: ana.id, assignable: reach !== null },
        { id: carla.id, assignable: reach === 'all' },
      ],
    });
  }
  vi.spyOn(api, 'boardPeople').mockImplementation(() =>
    boardPeople === 'failed' ? Promise.reject(new Error('offline')) : new Promise(() => {}),
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<QueryClientProvider client={client}>{children}</QueryClientProvider>));
}

const people = (inputType: 'checkbox' | 'radio') =>
  [...container.querySelectorAll<HTMLInputElement>(`input[type="${inputType}"]`)].map((input) => ({
    name: [ana, bruno, carla].find((each) =>
      input.closest('label')!.textContent!.includes(each.name),
    )?.name,
    isTicked: input.checked,
    isFixed: input.disabled,
  }));

/** Someone already there, and whether the server lets Ana take them off. */
const there = ({ id, name }: UserResponse, canUnassign: boolean) => ({ id, name, canUnassign });
const taskOf = (...assignees: RemovablePersonResponse[]) =>
  ({ boardId: BOARD, canOpenBoard: true, assignees }) as unknown as TaskResponse;
const NOT_ALLOWED = 'Seu perfil não deixa tirar esta pessoa.';

const showAlocados = (
  task: TaskResponse,
  reach: PermissionReach,
  boardPeople?: 'loaded' | 'loading' | 'failed',
) => {
  show(<AssigneesPicker task={task} canChange onChange={onChange} />, reach, boardPeople);
  act(() => container.querySelector<HTMLButtonElement>('.round-add')!.click());
};
const onChange = vi.fn<(assigneeIds: string[]) => void>();

test('Alocados offers whom the person may assign; who is there beyond the reach stays, fixed', () => {
  showAlocados(taskOf(there(bruno, false)), 'own');

  expect(people('checkbox')).toEqual([
    { name: 'Ana Prado', isTicked: false, isFixed: false },
    { name: 'Bruno Lima', isTicked: true, isFixed: true },
  ]);
  expect(container.textContent).toContain(NOT_ALLOWED);
});

test('why someone cannot be taken off is text in sight beside them, not a hint on hover', () => {
  showAlocados(taskOf(there(bruno, false)), 'own');

  const reasons = [...container.querySelectorAll('label')].filter((each) =>
    each.textContent!.includes(NOT_ALLOWED),
  );
  expect(reasons).toHaveLength(1);
  expect(reasons[0]!.textContent).toContain('Bruno Lima');
  expect(reasons[0]!.querySelector('.visually-hidden')).toBeNull();
  expect(reasons[0]!.title).toBe('');
});

// Regression (permission reach, Task 10 review): "not offered by the board" was read as "beyond my
// reach", so a teammate deactivated or off the board could not be taken off, though the server
// lets them be.
test('at "sua equipe", a teammate the board no longer offers can still be taken off', () => {
  showAlocados(taskOf(there(bruno, true), there(carla, false)), 'team');

  expect(people('checkbox')).toEqual([
    { name: 'Ana Prado', isTicked: false, isFixed: false },
    { name: 'Bruno Lima', isTicked: true, isFixed: false },
    { name: 'Carla Dias', isTicked: true, isFixed: true },
  ]);
  act(() => container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!.click());
  expect(onChange).toHaveBeenCalledWith(['carla']);
});

test.each(['loading', 'failed'] as const)(
  'with the board’s people %s, nobody reads as refused, and whoever is there can be taken off',
  async (boardPeople) => {
    showAlocados(taskOf(there(bruno, true)), 'team', boardPeople);
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(people('checkbox')).toEqual([{ name: 'Bruno Lima', isTicked: true, isFixed: false }]);
    expect(container.textContent).not.toContain(NOT_ALLOWED);
  },
);

test('at "todos" everyone on the board is offered, and whoever is there can be taken off', () => {
  showAlocados(taskOf(there(bruno, true)), 'all');

  expect(people('checkbox')).toHaveLength(3);
  expect(people('checkbox').some((person) => person.isFixed)).toBe(false);
});

test('without Atribuir tarefas there is no + to open, and the people still show', () => {
  const task = taskOf(there(bruno, false));
  show(<AssigneesPicker task={task} canChange onChange={onChange} />, null);

  expect(container.querySelector('.round-add')).toBeNull();
  expect(container.textContent).toContain('Bruno Lima');
});

test('the list of bulk actions and new tasks offers only whom the person may assign', () => {
  show(
    <PeopleChecklist label="Alocados" boardId={BOARD} assigneeIds={[]} onChange={() => {}} />,
    'own',
  );

  expect(container.textContent).toContain('Ana Prado');
  expect(container.textContent).not.toContain('Carla Dias');
});

const newTaskAssignees = (assigneeIds: string[]) => (
  <AssigneesField
    labelId="alocados"
    boardId={BOARD}
    assigneeIds={assigneeIds}
    onChange={() => {}}
  />
);
const newTaskStepPerson = (personId: string | null) => (
  <NewTaskStepPerson boardId={BOARD} typeName="Revisão" personId={personId} onPick={() => {}} />
);

test.each([
  { what: 'its people', empty: newTaskAssignees([]), filled: newTaskAssignees([bruno.id]) },
  { what: 'a step’s person', empty: newTaskStepPerson(null), filled: newTaskStepPerson(bruno.id) },
])('without Atribuir tarefas, a new task shows $what with nothing to open', ({ empty, filled }) => {
  show(empty, null);
  expect(container.querySelector('button')).toBeNull();
  expect(container.textContent).toBe('Ninguém ainda');
  act(() => root!.unmount());
  container.remove();

  show(filled, null);
  expect(container.querySelector('button')).toBeNull();
  expect(container.textContent).toContain('Bruno Lima');
});

test('with Atribuir tarefas, a new task’s two lists of people open', () => {
  show(newTaskAssignees([]), 'own');
  act(() => container.querySelector('button')!.click());
  expect(people('checkbox').map((person) => person.name)).toEqual(['Ana Prado']);
  act(() => root!.unmount());
  container.remove();

  show(newTaskStepPerson(null), 'own');
  act(() => container.querySelector('button')!.click());
  expect(people('radio').map((person) => person.name)).toEqual([undefined, 'Ana Prado']);
});

const picker = (person: RemovablePersonResponse | null) => (
  <PlannedPersonPicker
    typeName="Revisão"
    person={person}
    offered={[ana]}
    isSaving={false}
    onPick={() => {}}
    boardId={BOARD}
    estimateMinutes={null}
  />
);

test('a step’s planned person beyond the reach shows without a picker: changing them is refused', () => {
  show(picker(there(carla, false)), 'own');
  expect(container.querySelector('button')).toBeNull();
  expect(container.querySelector('[title="Carla Dias"]')).not.toBeNull();
});

test('at "sua equipe", a planned teammate the board no longer offers can be replaced or cleared', () => {
  show(picker(there(bruno, true)), 'team');
  act(() => container.querySelector('button')!.click());

  expect(people('radio').map((person) => person.name)).toEqual([
    undefined, // Ninguém ainda
    'Bruno Lima',
    'Ana Prado',
  ]);
});

test('a step with nobody, or with someone within the reach, can be changed', () => {
  show(picker(null), 'own');
  act(() => container.querySelector('button')!.click());
  expect(people('radio')).toHaveLength(2);
  act(() => root!.unmount());
  container.remove();

  show(picker(there(ana, true)), 'own');
  expect(container.querySelector('button')).not.toBeNull();
});

test('without Atribuir tarefas nobody can be planned for a step', () => {
  show(picker(null), null);
  expect(container.querySelector('button')).toBeNull();
});
