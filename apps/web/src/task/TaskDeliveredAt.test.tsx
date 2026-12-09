// @vitest-environment happy-dom
// The task screen's "Entregue em": when a delivered task entered its delivery stage, to the minute,
// as Runrun.it's "Data de entrega" shows it (owner, 2026-12-09: task 64222 showed no delivery date
// here although the board card had one), and on one in Abortada (16979). Nothing on an open task.
import type { StageResponse, TaskResponse } from '@rr/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it } from 'vitest';
import '../i18n/index.js';
import { TaskDeliveredAt } from './TaskDeliveredAt.js';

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
  return { id, boardId: 'board-1', name: id, timeBehaviour, isAborted } as StageResponse;
}

const WORKING = stage('Trabalhando', 'counting');
const DELIVERED = stage('Entregue', 'done');
const ABORTED = stage('Abortada', 'done', true);
const STAGES = [WORKING, DELIVERED, ABORTED];

// 03/12/2026 16:02 where the test runs: the screen shows the person's own time zone.
const DELIVERED_AT = new Date(2026, 11, 3, 16, 2, 16).toISOString();
const taskIn = (stageId: string) => ({ stageId, enteredStageAt: DELIVERED_AT }) as TaskResponse;

function show(task: TaskResponse): string {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<TaskDeliveredAt task={task} stages={STAGES} />));
  return container.textContent ?? '';
}

it('a delivered task shows the day and time it was delivered', () => {
  expect(show(taskIn('Entregue'))).toBe('Entregue em03/12/26 16:02');
});

it('a task in an open stage shows nothing', () => {
  expect(show(taskIn('Trabalhando'))).toBe('');
});

it('a task in Abortada shows the day and time it got there too', () => {
  expect(show(taskIn('Abortada'))).toBe('Entregue em03/12/26 16:02');
});

it('nothing shows while the board and its stages are unknown', () => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<TaskDeliveredAt task={taskIn('Entregue')} stages={[]} />));
  expect(container.textContent).toBe('');
});
