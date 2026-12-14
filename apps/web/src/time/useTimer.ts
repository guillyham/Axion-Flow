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
import { putFirstInShownPriorities, rereadPriorities } from '../eu/myPriorities.js';
import { ownWrites } from '../live/ownWrites.js';
import { usePreferences } from '../preferences.js';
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

/** A play or pause the person pressed whose answer, and the timer read after it, are on their way. */
export type PendingTimer = { action: 'start' | 'pause'; taskNumber: number };

/**
 * The task whose play runs as the person last asked: `fromServer` (the running timer as last read)
 * changed by the play or pause still on its way. Lists show this at once, so a press moves its row
 * before a busy server answers (owner, 2026-12-09); the timer read after the answer confirms it.
 */
export function runningTaskAsAsked(
  fromServer: number | null,
  pending: PendingTimer | null,
): number | null {
  if (pending === null) return fromServer;
  if (pending.action === 'start') return pending.taskNumber;
  return fromServer === pending.taskNumber ? null : fromServer;
}

/** Play and pause on a task, for the person signed in. */
export function useTimerActions() {
  const refreshTime = useRefreshTime();
  const refreshAfterTimer = (_answer: unknown, _error: unknown, taskNumber: number) =>
    refreshTime([taskNumber]);
  const runWithColumnRules = useColumnRules();
  const queryClient = useQueryClient();
  // "Fica em primeiro": the server saves a played task first in the person's order (Eu › Por
  // prioridade), so it stays first after pause; it shows there at once and is read again after.
  const putsFirst = usePreferences().preferences.priorityOnPlay === 'staysFirst';
  // Play may move the task into the working column, whose rules (Regras de colunas) may refuse it.
  const start = useMutation({
    mutationFn: (taskNumber: number) =>
      runWithColumnRules({ taskNumber, isDelivery: false }, (override) =>
        override ? api.startTimerAnyway(taskNumber) : api.startTimer(taskNumber),
      ),
    onMutate: (taskNumber) => {
      // Play may move and assign the task; its echo must read the task again (live/ownWrites.ts).
      ownWrites.writingTo(taskNumber);
      if (putsFirst) putFirstInShownPriorities(queryClient, taskNumber);
    },
    onSettled: async (answer, error, taskNumber) => {
      await Promise.all([
        refreshAfterTimer(answer, error, taskNumber),
        putsFirst ? rereadPriorities(queryClient) : undefined,
      ]);
    },
  });
  const pause = useMutation({
    mutationFn: api.pauseTimer,
    // Pause may move the task too (a paused column).
    onMutate: (taskNumber) => ownWrites.writingTo(taskNumber),
    onSettled: refreshAfterTimer,
  });
  // Pending until the time read after it has come back (onSettled waits for it), so the change
  // stays on screen until the server's own figures replace it.
  const pending: PendingTimer[] = [];
  if (start.isPending) pending.push({ action: 'start', taskNumber: start.variables });
  if (pause.isPending) pending.push({ action: 'pause', taskNumber: pause.variables });
  // Both on their way (play, then pause at once): the one pressed last is what the person wants.
  if (pending.length === 2 && pause.submittedAt < start.submittedAt) pending.reverse();
  return {
    start: (taskNumber: number) => start.mutate(taskNumber),
    pause: (taskNumber: number) => pause.mutate(taskNumber),
    isPending: start.isPending || pause.isPending,
    pending: pending.at(-1) ?? null,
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
