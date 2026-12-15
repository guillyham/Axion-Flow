// @vitest-environment happy-dom
// The task screen's top row (owner request 2026-12-09): Entregar sits right before Urgente and
// moves the task straight to the board's delivery stage (stages.ts deliveryStage), says why when
// the board has none, and is not there for a finished task or for someone who may not move it.
// Urgente is an icon, its name in aria-label and title. The ⋯ menu is the board card's own.
import type { BoardDetailResponse, StageResponse, TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { StageStepper } from './StageStepper.js';
import { TaskTopRow } from './TaskTopRow.js';
import type { TaskActions } from './useTaskActions.js';

// The ⋯ menu's "Abrir em janela" navigates; nothing here follows it.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
// The timer asks the API for the task's time; this row's other controls are what is tested.
vi.mock('./PlayButton.js', () => ({ PlayButton: () => null }));

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function stage(
  id: string,
  timeBehaviour: StageResponse['timeBehaviour'],
  isAborted = false,
): StageResponse {
  return {
    id,
    boardId: 'board-1',
    name: id,
    position: id,
    timeBehaviour,
    isFixed: false,
    isAborted,
    isOrganizedAutomatically: false,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
}

function boardWith(stages: StageResponse[]): BoardDetailResponse {
  return { id: 'board-1', name: 'Sprint 161', stages } as BoardDetailResponse;
}

function taskIn(stageId: string, rights: Partial<TaskResponse> = {}): TaskResponse {
  return {
    number: 7,
    boardId: 'board-1',
    stageId,
    stageName: stageId,
    assignees: [],
    canEdit: true,
    canDelete: true,
    canOpenBoard: true,
    isLocked: false,
    isUrgent: false,
    ...rights,
  } as TaskResponse;
}

const WORKING = stage('Trabalhando', 'counting');
const PAUSED = stage('Pausado', 'paused');
const ABORTED = stage('Abortada', 'done', true);
const DELIVERED = stage('Entregue', 'done');

function clientWithMe(): QueryClient {
  const client = new QueryClient();
  client.setQueryData(keys.me, {
    id: 'user-ana',
    profile: { isAdministrator: false, permissions: ['tasks.create', 'tasks.delete'] },
  } as never);
  return client;
}

function render(element: React.ReactElement) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(<QueryClientProvider client={clientWithMe()}>{element}</QueryClientProvider>),
  );
}

function showTopRow(
  task: TaskResponse,
  board: BoardDetailResponse | null,
  onMoveToStage = vi.fn(),
  update = vi.fn(),
) {
  const actions = { update, isMoving: false } as unknown as TaskActions;
  render(
    <TaskTopRow
      task={task}
      board={board}
      actions={actions}
      onMoveToStage={onMoveToStage}
      onDeleted={() => {}}
    />,
  );
  return { onMoveToStage, update };
}

const deliverButton = () =>
  container!.querySelector<HTMLButtonElement>('button.task-top-row__deliver');
const urgentButton = () =>
  container!.querySelector<HTMLButtonElement>('button[aria-label="Urgente"]');

it('Entregar moves the task to the board’s first done stage that is not aborted', () => {
  const { onMoveToStage } = showTopRow(
    taskIn('Trabalhando'),
    boardWith([WORKING, PAUSED, ABORTED, DELIVERED]),
  );

  act(() => deliverButton()!.click());

  expect(deliverButton()!.title).toBe('Entregar: mover para Entregue');
  expect(onMoveToStage).toHaveBeenCalledWith('Entregue');
});

it('Entregar leads the top row, and Urgente is the first of its icons', () => {
  showTopRow(taskIn('Trabalhando'), boardWith([WORKING, DELIVERED]));

  expect(deliverButton()!.nextElementSibling!.firstElementChild).toBe(urgentButton());
});

it('on a board without a delivery stage Entregar shows, greyed out, and says why', () => {
  const { onMoveToStage } = showTopRow(
    taskIn('Trabalhando'),
    boardWith([WORKING, PAUSED, ABORTED]),
  );

  act(() => deliverButton()!.click());

  expect(deliverButton()!.getAttribute('aria-disabled')).toBe('true');
  expect(deliverButton()!.title).toBe(
    'Este quadro não tem uma etapa de entrega. Peça a quem administra o quadro para criar uma.',
  );
  expect(onMoveToStage).not.toHaveBeenCalled();
});

it('a task already in a done stage has no Entregar', () => {
  showTopRow(taskIn('Entregue', { isLocked: true }), boardWith([WORKING, DELIVERED]));
  expect(deliverButton()).toBeNull();

  act(() => root?.unmount());
  showTopRow(taskIn('Abortada', { isLocked: true }), boardWith([WORKING, ABORTED, DELIVERED]));
  expect(deliverButton()).toBeNull();
});

it('someone who may not move the task has no Entregar', () => {
  showTopRow(taskIn('Trabalhando', { canEdit: false }), boardWith([WORKING, DELIVERED]));
  expect(deliverButton()).toBeNull();

  act(() => root?.unmount());
  showTopRow(taskIn('Trabalhando', { canOpenBoard: false }), null);
  expect(deliverButton()).toBeNull();
});

it('the stage stepper has no Entregar of its own any more', () => {
  render(
    <StageStepper
      task={taskIn('Trabalhando')}
      board={boardWith([WORKING, DELIVERED])}
      isMoving={false}
      onMove={vi.fn()}
    />,
  );
  expect(deliverButton()).toBeNull();
});

it('Urgente is an icon button, named and titled, that toggles the task’s urgency', () => {
  const { update } = showTopRow(taskIn('Trabalhando'), boardWith([WORKING, DELIVERED]));

  const urgent = urgentButton()!;
  expect(urgent.title).toBe('Urgente');
  expect(urgent.getAttribute('aria-pressed')).toBe('false');
  expect(urgent.textContent).toBe('');
  expect(urgent.querySelector('svg')).not.toBeNull();

  act(() => urgent.click());
  expect(update).toHaveBeenCalledWith({ isUrgent: true });
});

it('someone who may not change the urgency sees an icon-only mark on an urgent task', () => {
  showTopRow(taskIn('Trabalhando', { canEdit: false, isUrgent: true }), null);

  expect(urgentButton()).toBeNull();
  const mark = container!.querySelector<HTMLElement>('[role="img"][aria-label="Urgente"]')!;
  expect(mark.title).toBe('Urgente');
  expect(mark.textContent).toBe('');
});

it('the ⋯ menu here is the board card’s: Abrir em janela, Criar a partir desta, Copiar link, Compartilhar tarefa, Apagar', () => {
  showTopRow(taskIn('Trabalhando'), boardWith([WORKING, DELIVERED]));

  act(() => container!.querySelector<HTMLButtonElement>('.card-menu__button')!.click());

  const items = [...container!.querySelectorAll('[role="menuitem"]')].map(
    (item) => item.textContent,
  );
  expect(items).toEqual([
    'Abrir em janela',
    'Criar a partir desta',
    'Copiar link',
    'Compartilhar tarefa',
    'Apagar',
  ]);
});

it('someone who follows the task without its board still has the ⋯ menu, with Copiar link and Compartilhar tarefa', () => {
  showTopRow(taskIn('Trabalhando', { canOpenBoard: false, canDelete: false }), null);

  act(() => container!.querySelector<HTMLButtonElement>('.card-menu__button')!.click());

  const items = [...container!.querySelectorAll('[role="menuitem"]')].map(
    (item) => item.textContent,
  );
  expect(items).toEqual(['Criar a partir desta', 'Copiar link', 'Compartilhar tarefa']);
});
