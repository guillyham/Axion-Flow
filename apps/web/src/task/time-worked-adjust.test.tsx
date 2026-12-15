// @vitest-environment happy-dom
// Tempo trabalhado's Ajustar tempo is for whoever may adjust their own hours and opens the task's
// board, as the server asks; editing the task, its estimate included, is another permission.
import type { PermissionKey, TaskPlanningResponse, TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { TimeWorked } from './TimeWorked.js';

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

const task = { number: 7, canEdit: false, canOpenBoard: true, estimateMinutes: null };

function show(
  permissions: PermissionKey[],
  changes: Partial<TaskResponse> = {},
  plannedFrom: TaskPlanningResponse['plannedFrom'] = null,
): void {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  client.setQueryData(keys.me, {
    id: 'ana',
    profile: { isAdministrator: false, permissions, reaches: {} },
  } as never);
  client.setQueryData(keys.taskPlanning(task.number), { plannedFrom } as never);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <TimeWorked task={{ ...task, ...changes } as TaskResponse} onChange={() => {}} />
      </QueryClientProvider>,
    ),
  );
}

function hasAdjustButton(permissions: PermissionKey[], changes: Partial<TaskResponse> = {}) {
  show(permissions, changes);
  return container.querySelector('button.time-worked__worked') !== null;
}

const estimateText = () => container.querySelector('.time-worked__estimate')!.textContent;
const editButton = () => container.querySelector('button.time-worked__estimate');

test('with Ajustar horas it shows, even on a task the person may not edit', () => {
  expect(hasAdjustButton(['time.adjust_own'])).toBe(true);
});

test('without Ajustar horas it does not', () => {
  expect(hasAdjustButton(['tasks.edit', 'time.justify_days'], { canEdit: true })).toBe(false);
});

test('a follower who cannot open the board has none: the server would not find the task', () => {
  expect(hasAdjustButton(['time.adjust_own'], { canOpenBoard: false })).toBe(false);
});

test('the estimate is the button that changes it, and says whose Planejamento it came from', () => {
  show([], { canEdit: true, estimateMinutes: 300 }, { taskNumber: 64285 } as never);

  expect(estimateText()).toBe('5h00');
  expect(editButton()!.getAttribute('title')).toBe(
    'Alterar a estimativa · do Planejamento de #64285',
  );
});

test('whoever may not edit the task sees the estimate as plain text', () => {
  show([], { estimateMinutes: 300 });

  expect(estimateText()).toBe('5h00');
  expect(editButton()).toBeNull();
});

test('without an estimate it offers to set one, only to whoever may', () => {
  show([], { canEdit: true });
  expect(estimateText()).toBe('Estimar');
  act(() => root?.unmount());
  container.remove();

  show([]);
  expect(estimateText()).toBe('Sem estimativa');
});
