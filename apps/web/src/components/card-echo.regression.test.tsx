// @vitest-environment happy-dom
// Regression: the card's Urgente flag and Apagar reloaded the board's cards at once, and then
// their own live echo reloaded the same cards again. The echo now skips what the write already
// reloaded (live/ownWrites.ts); anyone else's change still reloads the cards.
import type { TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { ownWrites } from '../live/ownWrites.js';
import type { LiveEvent } from '../live/socket.js';
import { keys } from '../queries.js';
import { DeleteTaskDialog } from './DeleteTaskDialog.js';
import { UrgentToggle } from './TaskCardParts.js';

const ME = 'user-ana';
const BOARD = 'board-1';
const task = { number: 7, boardId: BOARD, isUrgent: false, canEdit: true } as TaskResponse;
let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom's <dialog> has no showModal.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
});

async function show(element: ReactNode) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(<QueryClientProvider client={new QueryClient()}>{element}</QueryClientProvider>),
  );
}

function echoOf(type: string, actorId: string): LiveEvent {
  return {
    id: 'e1',
    type,
    entityType: 'task',
    entityId: 't7',
    payload: {},
    occurredAt: '2026-12-03T12:00:00.000Z',
    actor: { kind: 'user', id: actorId },
    subject: { taskNumber: 7, boardIds: [BOARD] },
  };
}

const boardCards = { queryKey: keys.boardTasks(BOARD) };

it('the echo of the Urgente flag does not reload the board’s cards again', async () => {
  vi.spyOn(api, 'updateTask').mockResolvedValue({ ...task, isUrgent: true, flags: [] });
  await show(<UrgentToggle task={task} />);

  await act(async () => container!.querySelector('button')!.click());

  expect(ownWrites.appliedFor(echoOf('task.updated', ME), ME)).toContainEqual(boardCards);
  expect(ownWrites.appliedFor(echoOf('task.updated', 'user-bruno'), ME)).toEqual([]);
});

it('the echo of Apagar does not reload the board’s cards again', async () => {
  vi.spyOn(api, 'deleteTask').mockResolvedValue(undefined as never);
  await show(<DeleteTaskDialog task={task} onClose={() => {}} onDeleted={() => {}} />);

  const confirm = container!.querySelector<HTMLButtonElement>('.button--danger')!;
  await act(async () => confirm.click());

  expect(ownWrites.appliedFor(echoOf('task.deleted', ME), ME)).toContainEqual(boardCards);
});
