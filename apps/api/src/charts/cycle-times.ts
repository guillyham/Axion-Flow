// Cycle time (spec §16): for each task delivered on the board, the time from when work on it
// began to its delivery. Work began when it first entered a working column of this board (one that
// counts or pauses time); a task that never did (an imported one, whose path through the columns
// is not on record) starts at the first time recorded on it (for an imported task, Runrun.it's
// start date counts as such), and one with neither is left out and counted, so the chart can say
// how many it could not measure. Its end is the delivery, for an imported task Runrun.it's close
// date (history-from-events.ts).
import { localDate, type CycleTimeResponse } from '@rr/shared';
import { isDoneStage, isWorkingStage, type ChartStage, type TaskHistory } from './task-changes.js';

const MS_PER_HOUR = 3_600_000;

export type CycleTimesInput = {
  stages: ChartStage[];
  tasks: TaskHistory[];
  timeZone: string;
  /** Only deliveries from `firstDay` to `lastDay` are listed: the days the charts show. */
  firstDay: string;
  lastDay: string;
};

export type CycleTimes = {
  cycleTimes: CycleTimeResponse[];
  averageHours: number | null;
  deliveredWithoutStart: number;
};

/** When the task entered a working column first, and when it last entered a done column from outside one. */
export function milestonesOf(task: TaskHistory, stages: ChartStage[]) {
  const stageOf = new Map(stages.map((stage) => [stage.id, stage]));
  let firstWorkingAt: Date | null = null;
  let deliveredAt: Date | null = null;
  let isDelivered = false;

  for (const change of task.changes) {
    if (change.kind !== 'placed') continue;
    const stage = change.stageId === null ? undefined : stageOf.get(change.stageId);
    if (firstWorkingAt === null && isWorkingStage(stage)) firstWorkingAt = change.at;
    const entersDone = isDoneStage(stage);
    if (entersDone && !isDelivered) deliveredAt = change.at;
    isDelivered = entersDone;
  }
  return { firstWorkingAt, deliveredAt: isDelivered ? deliveredAt : null };
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

export function cycleTimes(input: CycleTimesInput): CycleTimes {
  const listed: CycleTimeResponse[] = [];
  let deliveredWithoutStart = 0;

  for (const task of input.tasks) {
    const { firstWorkingAt, deliveredAt } = milestonesOf(task, input.stages);
    if (deliveredAt === null) continue;
    const deliveredDay = localDate(deliveredAt, input.timeZone);
    if (deliveredDay < input.firstDay || deliveredDay > input.lastDay) continue;

    const workedBefore =
      task.firstWorkedAt !== null && task.firstWorkedAt <= deliveredAt ? task.firstWorkedAt : null;
    const startedAt = firstWorkingAt ?? workedBefore;
    if (startedAt === null) {
      deliveredWithoutStart += 1;
      continue;
    }
    listed.push({
      number: task.number,
      title: task.title,
      startedAt: startedAt.toISOString(),
      deliveredAt: deliveredAt.toISOString(),
      deliveredDay,
      hours: roundToTenth((deliveredAt.getTime() - startedAt.getTime()) / MS_PER_HOUR),
      startedFrom: firstWorkingAt ? 'stage' : 'time_entry',
    });
  }

  listed.sort((first, second) => first.deliveredAt.localeCompare(second.deliveredAt));
  const totalHours = listed.reduce((sum, cycle) => sum + cycle.hours, 0);
  const averageHours = listed.length === 0 ? null : roundToTenth(totalHours / listed.length);
  return { cycleTimes: listed, averageHours, deliveredWithoutStart };
}
