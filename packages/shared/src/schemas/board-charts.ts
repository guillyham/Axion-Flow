// A board's sprint charts (spec §16, "Charts appear automatically on the board"): burndown,
// burnup, scope churn, cumulative flow and cycle time, as `GET /boards/:id/charts` serves them.
// Every number is computed from the permanent `events` history (apps/api/src/charts/); the web
// draws them in the "Gráficos do sprint" dialog.
import { z } from 'zod';
import { stageTimeBehaviours } from './board.js';

/**
 * An amount of work, in both units the dialog can show: how many tasks, and their estimates in
 * minutes (a task without an estimate adds nothing to the minutes). The dialog's Horas / Tarefas
 * switch picks one.
 */
export const workAmount = z.object({
  tasks: z.number().int(),
  minutes: z.number().int(),
});
export type WorkAmount = z.infer<typeof workAmount>;

/** The ideal line's share of the work: a fraction of tasks and minutes on most days. */
export const idealAmount = z.object({ tasks: z.number(), minutes: z.number() });

/**
 * Where the sprint's first and last day came from (apps/api/src/charts/sprint-period.ts).
 * `board`: the dates set on the board (Quadros › ⋯ › Datas do sprint). `task_dates`: the board's
 * tasks' desired start and due dates. Inferred otherwise: `work_started`, when work on its tasks
 * first started; `first_activity`, the first thing that happened to one of its tasks;
 * `last_delivery`, the last delivery of a board whose tasks are all finished; `locked`, when the
 * board was locked (or a later delivery); `today`, while tasks are still open.
 */
export const sprintStartSources = [
  'board',
  'task_dates',
  'work_started',
  'first_activity',
] as const;
export const sprintEndSources = [
  'board',
  'task_dates',
  'last_delivery',
  'locked',
  'today',
] as const;

export const sprintPeriodResponse = z.object({
  /** Days as `YYYY-MM-DD` in the company's time zone. */
  startDay: z.string(),
  endDay: z.string(),
  today: z.string(),
  startSource: z.enum(sprintStartSources),
  endSource: z.enum(sprintEndSources),
  /** The period was longer than the charts show: only its last days are drawn. */
  isTrimmed: z.boolean(),
});
export type SprintPeriodResponse = z.infer<typeof sprintPeriodResponse>;

/** A column of the board, in board order, as the cumulative flow stacks them. */
export const chartStageResponse = z.object({
  id: z.string(),
  name: z.string(),
  timeBehaviour: z.enum(stageTimeBehaviours),
});

/**
 * What the board looked like at the end of one day. `byStage` follows `stages` (same order), and
 * ends with one more entry: tasks whose column then is not on record (imported tasks before
 * Runrun.it delivered them; see apps/api/src/charts/task-histories.ts).
 */
export const chartDayActualResponse = z.object({
  scope: workAmount,
  done: workAmount,
  remaining: workAmount,
  added: workAmount,
  removed: workAmount,
  byStage: z.array(workAmount),
});
export type ChartDayActualResponse = z.infer<typeof chartDayActualResponse>;

/** One day of the sprint. `actual` is null for the days still to come. */
export const chartDayResponse = z.object({
  day: z.string(),
  /**
   * The burndown's ideal line: the work committed on the first day, falling evenly to zero. Null
   * before the first day with work, when the sprint's dates start earlier.
   */
  ideal: idealAmount.nullable(),
  actual: chartDayActualResponse.nullable(),
});
export type ChartDayResponse = z.infer<typeof chartDayResponse>;

/** One delivered task's cycle time: from first entering a working column to its delivery. */
export const cycleTimeResponse = z.object({
  number: z.number().int(),
  title: z.string(),
  startedAt: z.iso.datetime(),
  deliveredAt: z.iso.datetime(),
  deliveredDay: z.string(),
  hours: z.number(),
  /** `stage`: it entered a working column; `time_entry`: no such move, its first recorded time. */
  startedFrom: z.enum(['stage', 'time_entry']),
});
export type CycleTimeResponse = z.infer<typeof cycleTimeResponse>;

export const boardChartsResponse = z.object({
  /** The unit the dialog opens in: hours when any task has an estimate, else tasks. */
  defaultUnit: z.enum(['hours', 'tasks']),
  /** How many tasks were on the board at some point of the period, and how many of them lack an estimate. */
  taskCount: z.number().int(),
  tasksWithoutEstimate: z.number().int(),
  period: sprintPeriodResponse,
  stages: z.array(chartStageResponse),
  days: z.array(chartDayResponse),
  cycleTimes: z.array(cycleTimeResponse),
  cycleTimeAverageHours: z.number().nullable(),
  /** Delivered tasks left out of the cycle time: nothing says when work on them started. */
  deliveredWithoutStart: z.number().int(),
});
export type BoardChartsResponse = z.infer<typeof boardChartsResponse>;
