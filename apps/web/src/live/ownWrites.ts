// The person's own writes, remembered for a moment so their live echo does not ask again for what
// the write's answer already put in the cache (a task saved: its summary is the answer, and the
// board's columns were reloaded at once). The echo still reloads everything else the event
// reaches (Registro, Eu, search, …), which the write did not touch.
//
// Only this browser tab remembers its writes: the same person's other tabs and devices have none,
// so the event reloads everything there, as it does for everyone else.
import type { QueryFilters } from '@tanstack/react-query';
import { keys } from '../queries.js';
import type { LiveEvent } from './socket.js';

/** How long after a write its echo is expected: the feed polls every 250 ms (realtime/feed.ts). */
export const OWN_WRITE_ECHO_MS = 5_000;

type OwnWrite = {
  isEchoOf: (event: LiveEvent) => boolean;
  applied: readonly QueryFilters[];
  until: number;
};

export type OwnWrites = {
  /** A write to task `taskNumber` whose answer brought `applied` up to date. */
  remember(taskNumber: number, applied: readonly QueryFilters[], now?: number): void;
  /** A save of something other than a task (its event's `entityId`) that reloaded `applied`. */
  rememberEntitySaved(entityId: string, applied: readonly QueryFilters[], now?: number): void;
  /** A task saved: its summary is the write's answer, and its board's cards were reloaded at once. */
  rememberTaskSaved(task: { number: number; boardId: string }): void;
  /** Planejamento saved: the write's answer is the task's whole Planejamento. */
  rememberPlanningSaved(taskNumber: number): void;
  /** Tasks whose boards' cards the write reloaded at once (a new task, a bulk action). */
  rememberBoardsReloaded(taskNumbers: readonly number[], boardIds: readonly string[]): void;
  /** What `event` need not reload: it is the echo of a write this tab just made. */
  appliedFor(event: LiveEvent, myUserId: string | null, now?: number): QueryFilters[];
};

export function createOwnWrites(): OwnWrites {
  let writes: OwnWrite[] = [];

  const remember = (taskNumber: number, applied: readonly QueryFilters[], now = Date.now()) => {
    const isEchoOf = (event: LiveEvent) => event.subject?.taskNumber === taskNumber;
    writes.push({ isEchoOf, applied, until: now + OWN_WRITE_ECHO_MS });
  };
  const boardCards = (boardIds: readonly string[]) =>
    boardIds.map((boardId) => ({ queryKey: keys.boardTasks(boardId) }));

  return {
    remember,
    rememberEntitySaved(entityId, applied, now = Date.now()) {
      const isEchoOf = (event: LiveEvent) => event.entityId === entityId;
      writes.push({ isEchoOf, applied, until: now + OWN_WRITE_ECHO_MS });
    },
    rememberTaskSaved(task) {
      remember(task.number, [
        { queryKey: keys.task(task.number), exact: true },
        ...boardCards([task.boardId]),
      ]);
    },
    rememberPlanningSaved(taskNumber) {
      remember(taskNumber, [{ queryKey: keys.taskPlanning(taskNumber) }]);
    },
    rememberBoardsReloaded(taskNumbers, boardIds) {
      for (const taskNumber of taskNumbers) remember(taskNumber, boardCards(boardIds));
    },
    appliedFor(event, myUserId, now = Date.now()) {
      writes = writes.filter((write) => write.until >= now);
      if (myUserId === null || event.actor.kind !== 'user' || event.actor.id !== myUserId) {
        return [];
      }
      return writes.filter((write) => write.isEchoOf(event)).flatMap((write) => write.applied);
    },
  };
}

/** The signed-in app's own writes (LiveConnection.tsx reads them for every event). */
export const ownWrites = createOwnWrites();
