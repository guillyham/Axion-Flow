// @vitest-environment happy-dom
// The ⚠ on a blocked task's card (owner, 2026-12-10: "show a little '!' with the triangle for the
// blocked tasks"): it reads the board's blocked tasks, the list the board's "Bloqueadas" counts,
// says in its name and tooltip what the task misses, and follows that list when it changes live.
import type { ColumnRuleResponse, TaskCardResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { AlertBadge } from './CardDetails.js';

// Web unit tests make no real requests: the card only reads what the board already asked for.
vi.mock('../api.js', async (original) => {
  const actual = await original<typeof import('../api.js')>();
  return { ...actual, api: { ...actual.api, boardBlockedTasks: vi.fn() } };
});

const sqlRule: ColumnRuleResponse = {
  id: 'rule-sql',
  stageId: 'stage-done',
  stageName: 'Entregue',
  requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
  taskTypes: null,
};
const changelogRule: ColumnRuleResponse = {
  id: 'rule-changelog',
  stageId: 'stage-review',
  stageName: 'Revisão',
  requirement: { kind: 'description_text', text: 'Changelog' },
  taskTypes: null,
};

const blockedTask = { id: 'task-1', number: 101, boardId: 'board-1' } as TaskCardResponse;
const freeTask = { id: 'task-2', number: 102, boardId: 'board-1' } as TaskCardResponse;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function boardWithBlocked(blocked: Record<string, readonly ColumnRuleResponse[]>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.boardBlockedTasks('board-1'), blocked);
  return client;
}

function showBadges(client: QueryClient) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        {[blockedTask, freeTask].map((task) => (
          <div key={task.id} data-number={task.number}>
            <AlertBadge task={task} />
          </div>
        ))}
      </QueryClientProvider>,
    ),
  );
}

const badgeOf = (task: TaskCardResponse) =>
  container!.querySelector<HTMLElement>(`[data-number="${task.number}"] .alert-badge`);

test('a blocked task’s card shows the ⚠ with what it misses; a free task’s shows none', () => {
  showBadges(boardWithBlocked({ [blockedTask.id]: [sqlRule, changelogRule] }));

  const badge = badgeOf(blockedTask)!;
  expect(badge).not.toBeNull();
  expect(badge.getAttribute('role')).toBe('img');
  const reasons =
    'Bloqueada: para entrar em Entregue, falta anexo .sql; ' +
    'para entrar em Revisão, falta texto “Changelog” na descrição';
  expect(badge.getAttribute('aria-label')).toBe(reasons);
  expect(badge.getAttribute('title')).toBe(reasons);
  expect(badge.querySelector('svg')).not.toBeNull();
  expect(badge.textContent).toBe('2');
  expect(badgeOf(freeTask)).toBeNull();
});

test('the ⚠ follows the board’s blocked tasks when they change', async () => {
  const client = boardWithBlocked({ [blockedTask.id]: [sqlRule] });
  showBadges(client);
  expect(badgeOf(blockedTask)).not.toBeNull();

  // What a live event's refetch does: the board's blocked tasks are now another list.
  await act(async () => {
    client.setQueryData(keys.boardBlockedTasks('board-1'), { [freeTask.id]: [sqlRule] });
    await new Promise((settled) => setTimeout(settled, 0));
  });

  expect(badgeOf(blockedTask)).toBeNull();
  expect(badgeOf(freeTask)!.getAttribute('aria-label')).toBe(
    'Bloqueada: para entrar em Entregue, falta anexo .sql',
  );
});

test('before the board’s blocked tasks have come, no card shows the ⚠', () => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const client = new QueryClient();
  act(() =>
    root!.render(
      <QueryClientProvider client={client}>
        <div data-number={blockedTask.number}>
          <AlertBadge task={blockedTask} />
        </div>
      </QueryClientProvider>,
    ),
  );

  expect(badgeOf(blockedTask)).toBeNull();
});
