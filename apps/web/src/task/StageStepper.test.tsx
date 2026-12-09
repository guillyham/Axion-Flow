// @vitest-environment happy-dom
// The stage stepper's Entregar button: it moves the task straight to the board's delivery stage
// (stages.ts deliveryStage), says why when the board has none, and is not there for a task that
// is already finished or for someone who may not move it.
import type { BoardDetailResponse, StageResponse, TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { StageStepper } from './StageStepper.js';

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
    canOpenBoard: true,
    isLocked: false,
    ...rights,
  } as TaskResponse;
}

const WORKING = stage('Trabalhando', 'counting');
const PAUSED = stage('Pausado', 'paused');
const ABORTED = stage('Abortada', 'done', true);
const DELIVERED = stage('Entregue', 'done');

function showStepper(task: TaskResponse, board: BoardDetailResponse, onMove = vi.fn()) {
  const client = new QueryClient();
  client.setQueryData(keys.me, {
    id: 'user-ana',
    profile: { isAdministrator: false, permissions: [] },
  } as never);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <StageStepper task={task} board={board} isMoving={false} onMove={onMove} />
      </QueryClientProvider>,
    ),
  );
  return onMove;
}

function deliverButton(): HTMLButtonElement | null {
  return container!.querySelector<HTMLButtonElement>('.stage-stepper__deliver');
}

it('Entregar moves the task to the board’s first done stage that is not aborted', () => {
  const onMove = showStepper(
    taskIn('Trabalhando'),
    boardWith([WORKING, PAUSED, ABORTED, DELIVERED]),
  );

  act(() => deliverButton()!.click());

  expect(deliverButton()!.getAttribute('aria-label')).toBe('Entregar');
  expect(deliverButton()!.title).toBe('Entregar: mover para Entregue');
  expect(onMove).toHaveBeenCalledWith('Entregue');
});

it('on a board without a delivery stage Entregar shows, greyed out, and says why', () => {
  const onMove = showStepper(taskIn('Trabalhando'), boardWith([WORKING, PAUSED, ABORTED]));

  act(() => deliverButton()!.click());

  expect(deliverButton()!.getAttribute('aria-disabled')).toBe('true');
  expect(deliverButton()!.title).toBe(
    'Este quadro não tem uma etapa de entrega. Peça a quem administra o quadro para criar uma.',
  );
  expect(onMove).not.toHaveBeenCalled();
});

it('a task already in a done stage has no Entregar', () => {
  showStepper(taskIn('Entregue'), boardWith([WORKING, DELIVERED]));
  expect(deliverButton()).toBeNull();

  act(() => root?.unmount());
  showStepper(taskIn('Abortada'), boardWith([WORKING, ABORTED, DELIVERED]));
  expect(deliverButton()).toBeNull();
});

it('someone who may not move the task has no Entregar', () => {
  showStepper(taskIn('Trabalhando', { canEdit: false }), boardWith([WORKING, DELIVERED]));
  expect(deliverButton()).toBeNull();
});
