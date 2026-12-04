// The timer's play and pause, and the clock that makes running timers tick (spec §15).
//
// After play or pause, every time on screen is read again: the task's, the board's cards', the
// person's running timer and their entries. Play may have paused another task, on another board.
// Other browsers learn of it from the live events (`time_entry.*` on the board and task topics);
// this tab's own echo skips the time it has just read (live/ownWrites.ts).
import { useMutation, useQueryClient, type Query } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useColumnRules } from '../components/ColumnRulePrompt.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';

/**
 * Keys that hold time: a task's or a board's (`[…, 'time']`), Eu's tasks', the running timer, the
 * entries.
 */
function holdsTime(query: Query): boolean {
  const key = query.queryKey;
  if (key.at(-1) === 'time') return true;
  const timeLists: unknown[] = [keys.myTimer[0], keys.timeEntries[0], keys.allTasksTime[0]];
  return timeLists.includes(key[0]);
}

/**
 * Reads every time on screen again after the person wrote time on `writtenTaskNumbers`; those
 * writes' live echoes skip it (live/ownWrites.ts).
 */
export function useRefreshTime(): (writtenTaskNumbers: readonly number[]) => Promise<void> {
  const queryClient = useQueryClient();
  return (writtenTaskNumbers) => {
    for (const taskNumber of writtenTaskNumbers) {
      ownWrites.remember(taskNumber, [{ predicate: holdsTime }]);
    }
    return queryClient.invalidateQueries({ predicate: holdsTime });
  };
}

/** Play and pause on a task, for the person signed in. */
export function useTimerActions() {
  const refreshTime = useRefreshTime();
  const refreshAfterTimer = (_answer: unknown, _error: unknown, taskNumber: number) =>
    refreshTime([taskNumber]);
  const runWithColumnRules = useColumnRules();
  // Play may move the task into the working column, whose rules (Regras de colunas) may refuse it.
  const start = useMutation({
    mutationFn: (taskNumber: number) =>
      runWithColumnRules({ taskNumber, isDelivery: false }, (override) =>
        override ? api.startTimerAnyway(taskNumber) : api.startTimer(taskNumber),
      ),
    onSettled: refreshAfterTimer,
  });
  const pause = useMutation({ mutationFn: api.pauseTimer, onSettled: refreshAfterTimer });
  return {
    start: (taskNumber: number) => start.mutate(taskNumber),
    pause: (taskNumber: number) => pause.mutate(taskNumber),
    isPending: start.isPending || pause.isPending,
    error: start.error ?? pause.error,
  };
}

/** Now, in milliseconds; while `isTicking`, it changes every second, so running clocks move. */
export function useNow(isTicking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isTicking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isTicking]);
  return now;
}
