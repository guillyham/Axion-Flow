// Runrun.it's time worked, as `pnpm time:reimport` reads it (design: time reimport, 2026-12-10).
//
// Three answers, all probed against the real API on 2026-12-10 with the owner's approval:
// - GET /reports/time_worked (documented): seconds per person, task and day, split into what the
//   timer counted (`automatic_time`) and what was typed by hand (`manual_time`). The reference
//   every other number is checked against.
// - GET /work_periods?task_id=… (not in Runrun.it's documentation): each timer period with its
//   start, end and `worked_time`. `worked_time` is what counts: it can be less than end − start.
// - GET /manual_work_periods?task_id=… (documented): each entry typed by hand, with its day and
//   stage, a page at a time.
import { z } from 'zod';

/** The last day brought from Runrun.it: from 2026-12-08 Axion Flow is the record (owner). */
export const LAST_IMPORTED_DAY = '2026-12-07';

/** The first day of the replacement unless `--from` says otherwise: this year (owner). */
export const DEFAULT_FROM = '2026-01-01';

const day = z.iso.date();
const seconds = z.number().int();

/** One line of the day report: a person's seconds on a task on a day. */
export const reportRow = z.object({
  user_id: z.string().nullable(),
  task_id: z.number().int().positive(),
  date: day,
  automatic_time: seconds,
  manual_time: seconds,
  time: seconds,
});
export type ReportRow = z.output<typeof reportRow>;

export const reportAnswer = z.object({
  result: z.array(reportRow),
  others: z.array(z.unknown()).optional(),
});

/** A timer period. `start` and `end` carry their UTC offset (`2026-11-12T09:35:27-03:00`). */
export const workPeriod = z.object({
  id: z.number().int(),
  task_id: z.number().int().positive(),
  user_id: z.string().nullable(),
  start: z.string(),
  end: z.string().nullable(),
  worked_time: seconds,
});
export type WorkPeriod = z.output<typeof workPeriod>;

/** An entry typed by hand. Its seconds can be negative (time taken off). */
export const typedEntry = z.object({
  id: z.number().int(),
  task_id: z.number().int().positive(),
  user_id: z.string().nullable(),
  seconds,
  date_to_apply: day,
  board_stage_id: z.number().int().nullable().optional(),
});
export type TypedEntry = z.output<typeof typedEntry>;
