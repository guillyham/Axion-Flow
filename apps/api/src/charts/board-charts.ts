// A board's sprint charts (spec §16), put together: the board's columns and sprint dates, its
// tasks' histories from `events` (task-histories.ts), the sprint's period (sprint-period.ts), the
// daily series (daily-series.ts) and the cycle times (cycle-times.ts). Computed on each request
// from the history, so imported history and late corrections always show.
import { boards, boardStages, events, type Db } from '@rr/db';
import { localDate, type BoardChartsResponse } from '@rr/shared';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { companyTimeZone } from '../commands/timers.js';
import { earlierDay } from './calendar-days.js';
import { cycleTimes, milestonesOf } from './cycle-times.js';
import { dailySeries } from './daily-series.js';
import { sprintPeriod } from './sprint-period.js';
import { isDoneStage, type ChartStage, type TaskHistory } from './task-changes.js';
import { boardTaskHistories } from './task-histories.js';
import { boardActivity } from './task-replay.js';

async function stagesOf(db: Db, boardId: string): Promise<ChartStage[]> {
  return db
    .select({
      id: boardStages.id,
      name: boardStages.name,
      timeBehaviour: boardStages.timeBehaviour,
    })
    .from(boardStages)
    .where(eq(boardStages.boardId, boardId))
    .orderBy(asc(boardStages.position));
}

/**
 * The board's own sprint dates, and when it was locked if it is: its last `board.updated` that
 * locked it (else, for a board made locked, its last change).
 */
async function boardDates(db: Db, boardId: string) {
  const [board] = await db
    .select({
      sprintStartsOn: boards.sprintStartsOn,
      sprintEndsOn: boards.sprintEndsOn,
      isLocked: boards.isLocked,
      updatedAt: boards.updatedAt,
    })
    .from(boards)
    .where(eq(boards.id, boardId));
  if (!board?.isLocked) return { ...board, lockedAt: null };
  const [locking] = await db
    .select({ occurredAt: events.occurredAt })
    .from(events)
    .where(
      and(
        eq(events.entityType, 'board'),
        eq(events.entityId, boardId),
        eq(events.type, 'board.updated'),
        sql`${events.payload}#>>'{after,isLocked}' = 'true'`,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1);
  return { ...board, lockedAt: locking?.occurredAt ?? board.updatedAt };
}

/** For each task, the day work on it first started, and the last day a task was delivered. */
function workDays(histories: TaskHistory[], stages: ChartStage[], timeZone: string) {
  const workStartDays: string[] = [];
  let lastDeliveryDay: string | null = null;
  for (const task of histories) {
    const { firstWorkingAt, deliveredAt } = milestonesOf(task, stages);
    const startedAt = firstWorkingAt ?? task.firstWorkedAt;
    if (startedAt) workStartDays.push(localDate(startedAt, timeZone));
    if (!deliveredAt) continue;
    const deliveredDay = localDate(deliveredAt, timeZone);
    if (lastDeliveryDay === null || deliveredDay > lastDeliveryDay) lastDeliveryDay = deliveredDay;
  }
  return { workStartDays, lastDeliveryDay };
}

/** The charts of a board the caller has already checked the reader can see. */
export async function boardCharts(
  db: Db,
  companyId: string,
  boardId: string,
  now: Date,
): Promise<BoardChartsResponse> {
  const timeZone = await companyTimeZone(db, companyId);
  const today = localDate(now, timeZone);
  const stages = await stagesOf(db, boardId);
  const stageOf = new Map(stages.map((stage) => [stage.id, stage]));
  const board = await boardDates(db, boardId);
  const { histories, desiredStartDates, desiredDueDates } = await boardTaskHistories(
    db,
    companyId,
    boardId,
    new Set(stageOf.keys()),
  );

  const activity = boardActivity(histories, timeZone, (stageId) =>
    isDoneStage(stageOf.get(stageId)),
  );
  const period = sprintPeriod({
    boardStartDay: board.sprintStartsOn ?? null,
    boardEndDay: board.sprintEndsOn ?? null,
    desiredStartDays: desiredStartDates.map((date) => localDate(date, timeZone)),
    desiredDueDays: desiredDueDates.map((date) => localDate(date, timeZone)),
    ...workDays(histories, stages, timeZone),
    firstActivityDay: activity?.firstDay ?? null,
    lockedDay: board.lockedAt ? localDate(board.lockedAt, timeZone) : null,
    hasOpenTasks: activity?.hasOpenTasks ?? false,
    today,
  });
  const series = dailySeries({
    stages,
    tasks: histories,
    timeZone,
    ...period,
    today,
    firstActivityDay: activity?.firstDay ?? null,
  });
  const cycles = cycleTimes({
    stages,
    tasks: histories,
    timeZone,
    firstDay: series.days[0]?.day ?? period.startDay,
    lastDay: earlierDay(period.endDay, today),
  });

  const hasEstimates = series.tasksWithoutEstimate < series.taskCount;
  return {
    defaultUnit: hasEstimates ? 'hours' : 'tasks',
    taskCount: series.taskCount,
    tasksWithoutEstimate: series.tasksWithoutEstimate,
    period: { ...period, today, isTrimmed: series.isTrimmed },
    stages,
    days: series.days,
    cycleTimes: cycles.cycleTimes,
    cycleTimeAverageHours: cycles.averageHours,
    deliveredWithoutStart: cycles.deliveredWithoutStart,
  };
}
