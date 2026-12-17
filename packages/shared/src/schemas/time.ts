// Time records (spec §15, §24): the play/pause timer and the time people add by hand.
// Durations are whole seconds; days are `YYYY-MM-DD` in the company's time zone.
import { z } from 'zod';
import { idInput, isoDateTime } from './common.js';
import { TASK_NUMBER_MAX } from './task.js';

export const timeEntrySources = ['timer', 'manual', 'imported'] as const;
export type TimeEntrySource = (typeof timeEntrySources)[number];

/** Why a running timer stopped: its person paused it, played another task, or the task moved. */
export const timerStopReasons = ['paused', 'switched', 'stage', 'unassigned'] as const;
export type TimerStopReason = (typeof timerStopReasons)[number];

/** The longest note on a manual entry ("Esquecimento", "reunião com o cliente"…). */
export const TIME_NOTE_MAX = 500;

/** The most one manual entry adds or removes: a whole day. */
export const MAX_ENTRY_SECONDS = 24 * 3600;

/** A calendar day as the API takes it. */
export const dayInput = z.iso.date();

/** Counted timer time at a server snapshot, ticking only inside the current working window. */
export const timerProjection = z.object({
  seconds: z.number().int().nonnegative(),
  asOf: isoDateTime,
  countingUntil: isoDateTime.nullable(),
  nextChangeAt: isoDateTime.nullable(),
});
export type TimerProjection = z.infer<typeof timerProjection>;

export const timeEntryResponse = z.object({
  id: z.string(),
  taskNumber: z.number().int(),
  taskTitle: z.string(),
  userId: z.string(),
  userName: z.string(),
  source: z.enum(timeEntrySources),
  /** Null for manual and imported time, which have a day and a duration but no clock times. */
  startedAt: isoDateTime.nullable(),
  /** Null while the timer is running. */
  endedAt: isoDateTime.nullable(),
  workedOn: z.string(),
  /** So far, for a running timer: up to the moment of the response. Negative removes time. */
  durationSeconds: z.number().int(),
  runningTime: timerProjection.optional(),
  note: z.string().nullable(),
  /** The stage the task was in (spec §19); null for manual time given no stage. */
  stageId: z.string().nullable(),
  createdAt: isoDateTime,
});
export type TimeEntryResponse = z.infer<typeof timeEntryResponse>;

export const timeEntryListResponse = z.object({ items: z.array(timeEntryResponse) });
export type TimeEntryListResponse = z.infer<typeof timeEntryListResponse>;

/** A timer running now: whose, and since when. */
export const runningTimerResponse = z.object({
  userId: z.string(),
  userName: z.string(),
  startedAt: isoDateTime,
  runningTime: timerProjection.optional(),
});
export type RunningTimerResponse = z.infer<typeof runningTimerResponse>;

/** One person's time on a task. `workedSeconds` leaves out their running timer, if any. */
export const taskPersonTimeResponse = z.object({
  userId: z.string(),
  userName: z.string(),
  workedSeconds: z.number().int(),
  runningSince: isoDateTime.nullable(),
  runningTime: timerProjection.optional(),
});

/** `GET /tasks/:number/time`. */
export const taskTimeResponse = z.object({
  taskNumber: z.number().int(),
  /** Every finished entry of everyone; add each active person's bounded `runningTime` projection. */
  workedSeconds: z.number().int(),
  people: z.array(taskPersonTimeResponse),
  /** Whether the viewer may press play here (`canTrackTime`). */
  canTrackTime: z.boolean(),
});
export type TaskTimeResponse = z.infer<typeof taskTimeResponse>;

const taskTimeDay = z.object({
  workedOn: dayInput,
  timerSeconds: z.number().int().nonnegative(),
  manualSeconds: z.number().int(),
  importedSeconds: z.number().int().nonnegative(),
  totalSeconds: z.number().int(),
});

/** Recorded time on one company workday, with person balances for targeted adjustments. */
export const taskDailyTimeResponse = z.object({
  taskNumber: z.number().int(),
  hasRunningTimer: z.boolean(),
  items: z.array(taskTimeDay),
  people: z
    .array(
      z.object({
        userId: z.string(),
        userName: z.string(),
        items: z.array(
          taskTimeDay.extend({
            /** Finished entries only. A deduction may take up to `totalSeconds`, a running timer's
             * time included. */
            recordedSeconds: z.number().int(),
          }),
        ),
      }),
    )
    .default([]),
  /**
   * Each running timer's counted snapshot and the day it counts on. The days above include it as
   * of `runningTime.asOf`; clients add what it counts after that to that day, until
   * `nextChangeAt`, instead of asking again.
   */
  running: z
    .array(z.object({ userId: z.string(), workedOn: dayInput, runningTime: timerProjection }))
    .default([]),
});
export type TaskDailyTimeResponse = z.infer<typeof taskDailyTimeResponse>;

/** One card's time on `GET /boards/:id/time`; only tasks with time or a running timer appear. */
export const boardTaskTimeResponse = z.object({
  taskNumber: z.number().int(),
  workedSeconds: z.number().int(),
  running: z.array(runningTimerResponse),
});

export const boardTimeResponse = z.object({ items: z.array(boardTaskTimeResponse) });
export type BoardTimeResponse = z.infer<typeof boardTimeResponse>;

/** How many tasks one `GET /tasks/time` can ask about (Eu's list, in parts when longer). */
export const TASK_TIME_NUMBERS_MAX = 200;

/** `GET /tasks/time?numbers=12,34`: the time of the tasks Eu lists, whatever their boards. */
export const tasksTimeQuery = z.object({
  numbers: z
    .string()
    .transform((text) => text.split(','))
    .pipe(
      z
        .array(z.coerce.number<string>().int().positive().max(TASK_NUMBER_MAX))
        .min(1)
        .max(TASK_TIME_NUMBERS_MAX),
    ),
});

/**
 * The same items as a board's time, for the tasks asked about. Tasks without time, and those the
 * reader cannot see or that do not exist, are left out alike.
 */
export const tasksTimeResponse = boardTimeResponse;
export type TasksTimeResponse = BoardTimeResponse;

/** `GET /me/timer`: the person's running timer, if any (one per person, spec §15). */
export const myTimerResponse = z.object({
  running: z
    .object({
      entryId: z.string(),
      taskNumber: z.number().int(),
      taskTitle: z.string(),
      startedAt: isoDateTime,
      runningTime: timerProjection.optional(),
    })
    .nullable(),
});
export type MyTimerResponse = z.infer<typeof myTimerResponse>;

/** `POST /tasks/:number/timer/start`: the new entry, and the person's timer it stopped, if one ran. */
/**
 * Play's optional body: `overrideColumnRules` when the person confirmed moving the task into a
 * working column whose rules (Regras de colunas) it does not meet, as on `POST /tasks/:n/move`.
 */
export const startTimerBody = z
  .strictObject({ overrideColumnRules: z.boolean().optional() })
  // Play without a body (the usual case) reaches the schema as null.
  .nullish();
export type StartTimerBody = z.input<typeof startTimerBody>;

export const timerStartResponse = z.object({
  entry: timeEntryResponse,
  stopped: timeEntryResponse.nullable(),
});
export type TimerStartResponse = z.infer<typeof timerStartResponse>;

/** `POST /tasks/:number/timer/pause`: the pieces the stretch was saved as, one per day. */
export const timerPauseResponse = z.object({ items: z.array(timeEntryResponse) });
export type TimerPauseResponse = z.infer<typeof timerPauseResponse>;

const secondsInput = z
  .number()
  .int()
  .min(-MAX_ENTRY_SECONDS)
  .max(MAX_ENTRY_SECONDS)
  .refine((seconds) => seconds !== 0, { error: 'must not be zero' });
const noteInput = z.string().trim().max(TIME_NOTE_MAX).nullable();

/**
 * `POST /tasks/:number/time-entries` (Ajustar, spec §24): time added (positive) or removed
 * (negative) on a day. Without `userId`, the actor's own; someone else's is for administrators
 * only.
 */
export const addTimeEntryBody = z.strictObject({
  workedOn: dayInput,
  durationSeconds: secondsInput,
  note: noteInput.default(null),
  userId: idInput.optional(),
  /** Left out: the stage the task is in now. Null: no stage. */
  stageId: idInput.nullable().optional(),
});
export type AddTimeEntryBody = z.input<typeof addTimeEntryBody>;

/** `PATCH /time-entries/:id`: a manual entry's day, duration or note. */
export const updateTimeEntryBody = z
  .strictObject({
    workedOn: dayInput.optional(),
    durationSeconds: secondsInput.optional(),
    note: noteInput.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    error: 'Send at least one field to change',
  });
export type UpdateTimeEntryBody = z.input<typeof updateTimeEntryBody>;

/**
 * `GET /time-entries`: one person's entries over a span of days (at most 62), newest first. A timer
 * still running gives one item for each day it has run, all with its `id`, as pausing it would save
 * them: only the last has no `endedAt`, and its `runningTime` counts that day alone.
 */
export const timeEntryListQuery = z
  .object({ userId: idInput.optional(), from: dayInput, to: dayInput })
  .refine((query) => query.from <= query.to, { error: '`from` must not be after `to`' })
  .refine((query) => daysBetween(query.from, query.to) <= 62, {
    error: 'At most 62 days at once',
  });
export type TimeEntryListQuery = z.infer<typeof timeEntryListQuery>;

function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}
