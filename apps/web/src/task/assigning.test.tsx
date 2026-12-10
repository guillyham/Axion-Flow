// @vitest-environment happy-dom
// Who the pickers offer (Atribuir tarefas at its reach): the people the server marks `assignable`
// on the board, never the rest, though someone already there stays in sight. The task's Alocados,
// the bulk and new-task list, and the person planned for a step all follow it.
import type { PermissionKey, PermissionReach, TaskResponse, UserResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { PeopleChecklist } from '../components/PeopleChecklist.js';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { AssigneesPicker } from './AssigneesPicker.js';
import { PlannedPersonPicker } from './PlannedPersonPicker.js';

vi.mock('../capacity/AssigneeCapacity.js', () => ({ AssigneeCapacity: () => null }));

const BOARD = 'board-1';
const ana = { id: 'ana', name: 'Ana Prado', isActive: true } as UserResponse;
const bruno = { id: 'bruno', name: 'Bruno Lima', isActive: true } as UserResponse;
const carla = { id: 'carla', name: 'Carla Dias', isActive: true } as UserResponse;

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

/** Shows `children` to Ana, whose Atribuir reaches `reach` (null: it is off). */
function show(children: ReactNode, reach: PermissionReach | null) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const permissions: PermissionKey[] = reach === null ? [] : ['tasks.assign'];
  const reaches = reach === null ? {} : { 'tasks.assign': reach };
  client.setQueryData(keys.me, {
    id: 'ana',
    profile: { isAdministrator: false, permissions, reaches },
  } as never);
  client.setQueryData(keys.users, [ana, bruno, carla]);
  const everyone = [ana, bruno, carla].map(({ id }) => id);
  client.setQueryData(keys.boardPeople(BOARD), {
    userIds: everyone,
    people: everyone.map((id) => ({
      id,
      assignable: reach === 'all' || (reach !== null && id === 'ana'),
    })),
  });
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

const task = { boardId: BOARD, canOpenBoard: true, assignees: [bruno] } as unknown as TaskResponse;

test('Alocados offers whom the person may assign; who is there beyond the reach stays, fixed', () => {
  show(<AssigneesPicker task={task} canChange onChange={() => {}} />, 'own');
  act(() => container.querySelector<HTMLButtonElement>('.round-add')!.click());

  expect(people('checkbox')).toEqual([
    { name: 'Ana Prado', isTicked: false, isFixed: false },
    { name: 'Bruno Lima', isTicked: true, isFixed: true },
  ]);
});

test('at "todos" everyone on the board is offered, and whoever is there can be taken off', () => {
  show(<AssigneesPicker task={task} canChange onChange={() => {}} />, 'all');
  act(() => container.querySelector<HTMLButtonElement>('.round-add')!.click());

  expect(people('checkbox')).toHaveLength(3);
  expect(people('checkbox').some((person) => person.isFixed)).toBe(false);
});

test('without Atribuir tarefas there is no + to open, and the people still show', () => {
  show(<AssigneesPicker task={task} canChange onChange={() => {}} />, null);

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

const picker = (person: UserResponse | null) => (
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
  show(picker(carla), 'own');
  expect(container.querySelector('button')).toBeNull();
  expect(container.querySelector('[title="Carla Dias"]')).not.toBeNull();
});

test('a step with nobody, or with someone within the reach, can be changed', () => {
  show(picker(null), 'own');
  act(() => container.querySelector('button')!.click());
  expect(people('radio')).toHaveLength(2);
  act(() => root!.unmount());
  container.remove();

  show(picker(ana), 'own');
  expect(container.querySelector('button')).not.toBeNull();
});

test('without Atribuir tarefas nobody can be planned for a step', () => {
  show(picker(null), null);
  expect(container.querySelector('button')).toBeNull();
});
