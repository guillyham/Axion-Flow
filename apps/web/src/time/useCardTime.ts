// A card's time on the board (spec §15, §19): worked so far, whose timer runs now and whether the
// viewer may press play. One request per board (`GET /boards/:id/time`), shared by every card;
// running timers tick locally inside their current window and refresh at schedule boundaries.
import { canTrackTime, type BoardTimeResponse, type TaskCardResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { boardTimeQuery, meQuery } from '../queries.js';
import { cardTime, taskEstimateSeconds, type CardRunner } from './timeTotals.js';
import { useNow } from './useTimer.js';

export type CardTime = {
  workedSeconds: number;
  /** Null: the task has no estimate. */
  estimateSeconds: number | null;
  /** Null: no timer runs on the task. */
  runner: CardRunner | null;
  /** Whether the viewer may give play here (`canTrackTime`). */
  canTrack: boolean;
};

type BoardTaskTime = BoardTimeResponse['items'][number];

/** The board's time by task number; a stable function, so the map is built once per answer. */
function byTaskNumber(answer: BoardTimeResponse): ReadonlyMap<number, BoardTaskTime> {
  return new Map(answer.items.map((item) => [item.taskNumber, item]));
}

export function useCardTime(task: TaskCardResponse): CardTime {
  const viewerId = useQuery(meQuery).data?.id ?? null;
  const { data: board } = useQuery({ ...boardTimeQuery(task.boardId), select: byTaskNumber });
  const time = board?.get(task.number);
  const nowMs = useNow((time?.running.length ?? 0) > 0);
  const { workedSeconds, runner } = cardTime(time, viewerId, nowMs);
  const assigneeIds = task.assignees.map((assignee) => assignee.id);
  return {
    workedSeconds,
    estimateSeconds: taskEstimateSeconds(task),
    runner,
    canTrack: !task.isLocked && canTrackTime(assigneeIds, viewerId),
  };
}
