// A sprint's first and last day (spec §16), and where each came from, so the chart can say it.
//
// 1. The board's own dates (Quadros › ⋯ › Datas do sprint), when someone set them.
// 2. Else the board's tasks' desired dates: the tasks of a sprint mostly share its start and due
//    dates, so the most common desired start day and the most common due day mark it, which one
//    stray task with an old or far date does not move.
// 3. Else they are inferred. Runrun.it has no sprint dates to import, so for imported boards this
//    is the usual case:
//    - the start is when work on the board's tasks first started (a working column entered, or
//      the first time recorded on it, Runrun.it's start date included), leaving out the earliest
//      2 %: a long-running board (Sprint 161) holds a few tasks started months earlier on another
//      board and moved in later, which would otherwise stretch the sprint back to them. Without
//      any work started, the first thing that happened on the board.
//    - the end is the last delivery once every task is finished; on a locked board with open
//      tasks, the day it was locked (or a later delivery); else today.
import type { SprintPeriodResponse } from '@rr/shared';
import { earlierDay, laterDay } from './calendar-days.js';

/** The earliest share of the work-start days left out of the inferred start (see the top). */
const EARLY_OUTLIER_SHARE = 0.02;

/** Every day is `YYYY-MM-DD` in the company's time zone. */
export type SprintPeriodInput = {
  /** The dates set on the board, if any. */
  boardStartDay: string | null;
  boardEndDay: string | null;
  /** The desired start and due days of the board's tasks. */
  desiredStartDays: string[];
  desiredDueDays: string[];
  /** For each task that has one, the day work on it first started. */
  workStartDays: string[];
  /** The first day anything happened to a task on the board; null when none ever was. */
  firstActivityDay: string | null;
  /** The last day a task still delivered was delivered. */
  lastDeliveryDay: string | null;
  /** The day the board was locked, when it is locked. */
  lockedDay: string | null;
  hasOpenTasks: boolean;
  today: string;
};

export type SprintPeriod = Pick<
  SprintPeriodResponse,
  'startDay' | 'endDay' | 'startSource' | 'endSource'
>;

type Start = Pick<SprintPeriod, 'startDay' | 'startSource'>;
type End = Pick<SprintPeriod, 'endDay' | 'endSource'>;

/** The day that appears most often; among equals, the one `prefer` picks. Null for none. */
function mostCommonDay(days: string[], prefer: (first: string, second: string) => string) {
  const counts = new Map<string, number>();
  for (const day of days) counts.set(day, (counts.get(day) ?? 0) + 1);
  let best: string | null = null;
  let bestCount = 0;
  for (const [day, count] of counts) {
    if (count > bestCount) {
      best = day;
      bestCount = count;
    } else if (count === bestCount && best !== null) {
      best = prefer(best, day);
    }
  }
  return best;
}

/** The first work-start day once the earliest few are left out; null for none. */
function workStartDay(days: string[]): string | null {
  if (days.length === 0) return null;
  const sorted = [...days].sort();
  return sorted[Math.floor(sorted.length * EARLY_OUTLIER_SHARE)]!;
}

function startOf(input: SprintPeriodInput): Start {
  if (input.boardStartDay) return { startDay: input.boardStartDay, startSource: 'board' };
  const desired = mostCommonDay(input.desiredStartDays, earlierDay);
  if (desired) return { startDay: desired, startSource: 'task_dates' };
  const workStarted = workStartDay(input.workStartDays);
  if (workStarted)
    return { startDay: earlierDay(workStarted, input.today), startSource: 'work_started' };
  const firstActivity = input.firstActivityDay ?? input.today;
  return { startDay: earlierDay(firstActivity, input.today), startSource: 'first_activity' };
}

function endOf(input: SprintPeriodInput, startDay: string): End {
  if (input.boardEndDay && input.boardEndDay >= startDay) {
    return { endDay: input.boardEndDay, endSource: 'board' };
  }
  const desired = mostCommonDay(input.desiredDueDays, laterDay);
  if (desired !== null && desired >= startDay) return { endDay: desired, endSource: 'task_dates' };

  const lastDelivery = input.lastDeliveryDay;
  if (!input.hasOpenTasks && lastDelivery !== null && lastDelivery >= startDay) {
    return { endDay: lastDelivery, endSource: 'last_delivery' };
  }
  if (input.lockedDay !== null) {
    const lockedEnd = lastDelivery ? laterDay(input.lockedDay, lastDelivery) : input.lockedDay;
    if (lockedEnd >= startDay) return { endDay: lockedEnd, endSource: 'locked' };
  }
  return { endDay: laterDay(input.today, startDay), endSource: 'today' };
}

export function sprintPeriod(input: SprintPeriodInput): SprintPeriod {
  const start = startOf(input);
  return { ...start, ...endOf(input, start.startDay) };
}
