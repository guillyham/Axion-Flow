// The live echo of the person's own write, from the event to the requests it causes: what the write
// already brought up to date is not asked for again; what it did not touch, and anyone else's
// change, still is.
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../queries.js';
import { queriesToRefresh } from './eventKeys.js';
import { COALESCE_MS, createLiveRefresher } from './liveRefresher.js';
import { createOwnWrites } from './ownWrites.js';
import type { LiveEvent } from './socket.js';

const ME = 'user-ana';
const BOARD = 'board-1';

function taskEvent(type: string, actorId: string, taskNumber = 7): LiveEvent {
  return {
    id: 'e1',
    type,
    entityType: 'task',
    entityId: 't7',
    payload: {},
    occurredAt: '2026-12-03T12:00:00.000Z',
    actor: { kind: 'user', id: actorId },
    subject: { taskNumber, boardIds: [BOARD] },
  };
}

/** A query on screen whose `queryFn` counts how often it is asked for. */
async function onScreen(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const queryFn = vi.fn(async () => ({}));
  new QueryObserver(queryClient, { queryKey, queryFn }).subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  queryFn.mockClear();
  return queryFn;
}

async function openTaskOnBoard(queryClient: QueryClient) {
  return {
    summary: await onScreen(queryClient, keys.task(7)),
    registro: await onScreen(queryClient, keys.taskLog(7)),
    column: await onScreen(queryClient, keys.column(BOARD, 'doing', 'position', {})),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the echo of a task the person saved', () => {
  it('asks again only for what the save did not bring (Registro), not the task or its cards', async () => {
    const queryClient = new QueryClient();
    const requests = await openTaskOnBoard(queryClient);
    const ownWrites = createOwnWrites();
    const refresher = createLiveRefresher(queryClient);

    ownWrites.rememberTaskSaved({ number: 7, boardId: BOARD });
    const echo = taskEvent('task.updated', ME);
    refresher.refresh(queriesToRefresh(echo), { alreadyApplied: ownWrites.appliedFor(echo, ME) });
    await vi.advanceTimersByTimeAsync(COALESCE_MS);

    expect(requests.summary).not.toHaveBeenCalled();
    expect(requests.column).not.toHaveBeenCalled();
    expect(requests.registro).toHaveBeenCalledTimes(1);
  });

  it('someone else’s change to the task still reloads all of it', async () => {
    const queryClient = new QueryClient();
    const requests = await openTaskOnBoard(queryClient);
    const ownWrites = createOwnWrites();
    const refresher = createLiveRefresher(queryClient);

    ownWrites.rememberTaskSaved({ number: 7, boardId: BOARD });
    const theirs = taskEvent('task.updated', 'user-bruno');
    refresher.refresh(queriesToRefresh(theirs), {
      alreadyApplied: ownWrites.appliedFor(theirs, ME),
    });
    await vi.advanceTimersByTimeAsync(COALESCE_MS);

    expect(requests.summary).toHaveBeenCalledTimes(1);
    expect(requests.column).toHaveBeenCalledTimes(1);
    expect(requests.registro).toHaveBeenCalledTimes(1);
  });
});

describe('the echo of tasks whose board the person’s write reloaded at once', () => {
  it('does not ask for the board’s cards again (a bulk action, a new task)', async () => {
    const queryClient = new QueryClient();
    const requests = await openTaskOnBoard(queryClient);
    const ownWrites = createOwnWrites();
    const refresher = createLiveRefresher(queryClient);

    ownWrites.rememberBoardsReloaded([7, 8], [BOARD]);
    for (const echo of [taskEvent('task.moved', ME, 7), taskEvent('task.moved', ME, 8)]) {
      refresher.refresh(queriesToRefresh(echo), { alreadyApplied: ownWrites.appliedFor(echo, ME) });
    }
    await vi.advanceTimersByTimeAsync(COALESCE_MS);

    expect(requests.column).not.toHaveBeenCalled();
    // The task's own screen was not part of the write: its echo reloads it.
    expect(requests.summary).toHaveBeenCalledTimes(1);
  });
});
