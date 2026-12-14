// The person's own writes, remembered for a moment so their live echo does not ask again for what
// the write's answer already put in the cache (a task saved: its summary is the answer, and the
// board's columns were reloaded at once). The echo still reloads everything else the event
// reaches (Registro, Eu, search, …), which the write did not touch.
//
// Only this browser tab remembers its writes: the same person's other tabs and devices have none,
// so the event reloads everything there, as it does for everyone else.
//
// Echoes are matched by task, not by write, so a write whose answer does not bring the task back
// (Play, pause: they may move and assign it) says so as it starts, and ends what the earlier writes
// to that task covered (bug 2026-12-14, task 64308: a save, then Play two seconds later; the save's
// cover took in Play's move and assignment, so the task screen kept its old column). Ending a cover
// early only costs a reload; keeping it hides a change.
import type { QueryFilters } from '@tanstack/react-query';
import { keys } from '../queries.js';
import type { LiveEvent } from './socket.js';

/** How long after a write its echo is expected: the feed polls every 250 ms (realtime/feed.ts). */
export const OWN_WRITE_ECHO_MS = 5_000;

type OwnWrite = {
  /** The task written, for a task's write; null for a save of something else. */
  taskNumber: number | null;
  isEchoOf: (event: LiveEvent) => boolean;
  applied: readonly QueryFilters[];
  until: number;
};

export type OwnWrites = {
  /**
   * A write to task `taskNumber` is on its way whose answer does not bring the task back: the echoes
   * from now on are not covered by what earlier writes to it brought up to date.
   */
  writingTo(taskNumber: number): void;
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
    writes.push({ taskNumber, isEchoOf, applied, until: now + OWN_WRITE_ECHO_MS });
  };
  const boardCards = (boardIds: readonly string[]) =>
    boardIds.map((boardId) => ({ queryKey: keys.boardTasks(boardId) }));

  return {
    writingTo(taskNumber) {
      writes = writes.filter((write) => write.taskNumber !== taskNumber);
    },
    remember,
    rememberEntitySaved(entityId, applied, now = Date.now()) {
      const isEchoOf = (event: LiveEvent) => event.entityId === entityId;
      writes.push({ taskNumber: null, isEchoOf, applied, until: now + OWN_WRITE_ECHO_MS });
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
