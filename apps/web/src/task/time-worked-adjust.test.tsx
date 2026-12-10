// @vitest-environment happy-dom
// Tempo trabalhado's Ajustar tempo is for whoever may adjust their own hours and opens the task's
// board, as the server asks; editing the task is another permission.
import type { PermissionKey, TaskResponse } from '@rr/shared';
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

function hasAdjustButton(permissions: PermissionKey[], changes: Partial<TaskResponse> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  client.setQueryData(keys.me, {
    id: 'ana',
    profile: { isAdministrator: false, permissions, reaches: {} },
  } as never);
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
  return container.querySelector('.time-worked__adjust') !== null;
}

test('with Ajustar horas it shows, even on a task the person may not edit', () => {
  expect(hasAdjustButton(['time.adjust_own'])).toBe(true);
});

test('without Ajustar horas it does not', () => {
  expect(hasAdjustButton(['tasks.edit', 'time.justify_days'], { canEdit: true })).toBe(false);
});

test('a follower who cannot open the board has none: the server would not find the task', () => {
  expect(hasAdjustButton(['time.adjust_own'], { canOpenBoard: false })).toBe(false);
});
