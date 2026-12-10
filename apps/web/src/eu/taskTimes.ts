// The time and estimate of each task in the Eu list (eu.dc.html, spec §15): the task's total so
// far, running timers included, the same figure the board's cards and the task screen show. It
// reads the listed tasks' time in one request (`GET /tasks/time`), not each of their boards' (which
// counts every task on the board), so a running task's clock carries on from its earlier total.
import type { TaskListRowResponse, TasksTimeResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { meQuery, tasksTimeQuery } from '../queries.js';
import { cardTime } from '../time/timeTotals.js';
import { useNow } from '../time/useTimer.js';

/** Time counted on one task, and what was estimated for it. */
export type TaskTime = {
  taskNumber: number;
  /** Seconds, so the list can show "32h31:58". */
  workedSeconds: number;
  /** Null when the task has no estimate. */
  estimateMinutes: number | null;
  /** A continuous task ("Contínua"): it is never delivered, so its estimate is not tracked. */
  isContinuous: boolean;
  isCounting?: boolean;
};

/**
 * Each task's time, by task number; before the answer has arrived every task is left out (the
 * list shows "—"). A task the answer leaves out has no time yet: it counts zero.
 */
export function taskTimesFrom(
  tasks: readonly TaskListRowResponse[],
  answer: TasksTimeResponse | undefined,
  nowMs: number,
  viewerId: string | null = null,
): ReadonlyMap<number, TaskTime> {
  const times = new Map<number, TaskTime>();
  if (!answer) return times;
  for (const task of tasks) {
    const item = answer.items.find((each) => each.taskNumber === task.number);
    const current = cardTime(item, viewerId, nowMs);
    times.set(task.number, {
      taskNumber: task.number,
      workedSeconds: current.workedSeconds,
      isCounting: current.runner?.isCounting ?? false,
      estimateMinutes: task.estimateMinutes,
      isContinuous: task.isOngoing,
    });
  }
  return times;
}

/** The Eu list's task times, ticking every second while a timer runs on one of them. */
export function useTaskTimes(tasks: readonly TaskListRowResponse[]): ReadonlyMap<number, TaskTime> {
  const viewerId = useQuery(meQuery).data?.id ?? null;
  const { data: answer } = useQuery(tasksTimeQuery(tasks.map((task) => task.number)));
  const isAnyRunning = answer?.items.some((item) => item.running.length > 0) ?? false;
  const nowMs = useNow(isAnyRunning);
  return taskTimesFrom(tasks, answer, nowMs, viewerId);
}
