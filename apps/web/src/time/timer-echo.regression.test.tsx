// @vitest-environment happy-dom
// Regression: play, pause and Eu's Ajustar horas read every time on screen again at once (the
// task's, the boards', the running timer, the entries), and then their own live echo read all of it
// a second time. The echo now skips what the write already reloaded, and still brings Registro.
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { useSaveTimeAdjustments } from '../eu/timeData.js';
import { queriesToRefresh } from '../live/eventKeys.js';
import { COALESCE_MS, createLiveRefresher } from '../live/liveRefresher.js';
import { OWN_WRITE_ECHO_MS, ownWrites } from '../live/ownWrites.js';
import type { LiveEvent } from '../live/socket.js';
import { keys } from '../queries.js';
import { useTimerActions } from './useTimer.js';

const ME = 'user-ana';
const BOARD = 'board-1';
let root: Root | undefined;
let timer: ReturnType<typeof useTimerActions> | undefined;
let saveAdjustments: ReturnType<typeof useSaveTimeAdjustments> | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
// Each test writes at its own moment, long after the last one's writes stopped expecting echoes
// (`ownWrites` is the app's one shared memory of writes).
let testMoment = Date.parse('2026-12-03T12:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  testMoment += 2 * OWN_WRITE_ECHO_MS;
  vi.setSystemTime(testMoment);
});
afterEach(() => {
  act(() => root?.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function TimeControls() {
  timer = useTimerActions();
  saveAdjustments = useSaveTimeAdjustments();
  return null;
}

/** A query on screen whose `queryFn` counts how often it is asked for. */
async function onScreen(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const queryFn = vi.fn(async () => ({}));
  new QueryObserver(queryClient, { queryKey, queryFn }).subscribe(() => {});
  await act(async () => {});
  return queryFn;
}

function echoOf(type: string, actorId: string): LiveEvent {
  return {
    id: 'e1',
    type,
    entityType: 'time_entry',
    entityId: 'entry-1',
    payload: {},
    occurredAt: '2026-12-03T12:00:00.000Z',
    actor: { kind: 'user', id: actorId },
    subject: { taskNumber: 7, boardIds: [BOARD] },
  };
}

/** Makes `write` with every figure of time on screen, then hears `echo`: what does it ask for? */
async function writeThenHear(write: () => unknown, echo: LiveEvent) {
  vi.spyOn(api, 'startTimer').mockResolvedValue({} as never);
  vi.spyOn(api, 'addTimeEntry').mockResolvedValue({} as never);
  const queryClient = new QueryClient();
  const requests = {
    taskTime: await onScreen(queryClient, keys.taskTime(7)),
    boardTime: await onScreen(queryClient, keys.boardTime(BOARD)),
    myTimer: await onScreen(queryClient, keys.myTimer),
    registro: await onScreen(queryClient, keys.taskLog(7)),
  };
  root = createRoot(document.createElement('div'));
  await act(async () =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <TimeControls />
      </QueryClientProvider>,
    ),
  );
  await act(async () => write());
  for (const request of Object.values(requests)) request.mockClear();

  const refresher = createLiveRefresher(queryClient);
  refresher.refresh(queriesToRefresh(echo), { alreadyApplied: ownWrites.appliedFor(echo, ME) });
  await act(() => new Promise((resolve) => setTimeout(resolve, COALESCE_MS + 10)));
  return requests;
}

it('the echo of the person’s own play does not read the time again, only Registro', async () => {
  const requests = await writeThenHear(() => timer!.start(7), echoOf('time_entry.started', ME));

  expect(requests.taskTime).not.toHaveBeenCalled();
  expect(requests.boardTime).not.toHaveBeenCalled();
  expect(requests.myTimer).not.toHaveBeenCalled();
  expect(requests.registro).toHaveBeenCalledTimes(1);
});

it('someone else’s play on the same task still reads the time again', async () => {
  const requests = await writeThenHear(
    () => timer!.start(7),
    echoOf('time_entry.started', 'user-bruno'),
  );

  expect(requests.taskTime).toHaveBeenCalledTimes(1);
  expect(requests.boardTime).toHaveBeenCalledTimes(1);
});

it('the echo of Eu’s Ajustar horas does not read the time again, only Registro', async () => {
  const adjustment = { taskNumber: 7, minutes: 30, teamId: null, stageId: null };
  const requests = await writeThenHear(
    () => saveAdjustments!('2026-12-02', [adjustment]),
    echoOf('time_entry.added', ME),
  );

  expect(requests.taskTime).not.toHaveBeenCalled();
  expect(requests.boardTime).not.toHaveBeenCalled();
  expect(requests.myTimer).not.toHaveBeenCalled();
  expect(requests.registro).toHaveBeenCalledTimes(1);
});
