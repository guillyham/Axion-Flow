// Runrun.it's time worked, as `pnpm time:reimport` reads it (design: time reimport, 2026-12-10).
//
// One answer: GET /reports/time_worked (documented), grouped by person, task, day, stage and team.
// Each line holds the seconds the timer counted (`automatic_time`) and those typed by hand
// (`manual_time`). Grouped this way the report gives exactly the lines of Runrun.it's "Timesheet
// por cliente" export (checked on 2026-12-10 against the owner's November file: all 321 lines,
// to the second), so imported entries made from it give the same spreadsheets (owner's choice).
import { z } from 'zod';

/** The last day brought from Runrun.it: from 2026-12-08 Axion Flow is the record (owner). */
export const LAST_IMPORTED_DAY = '2026-12-07';

/** The first day of the replacement unless `--from` says otherwise: this year (owner). */
export const DEFAULT_FROM = '2026-01-01';

const seconds = z.number().int();

/** One line of the day report: a person's seconds on a task, on a day, in a stage, for a team. */
export const reportRow = z.object({
  user_id: z.string().nullable(),
  /** The person's name in Runrun.it, which its exports use (only the check reads it). */
  user_name: z.string().nullable().optional(),
  task_id: z.number().int().positive(),
  date: z.iso.date(),
  /** The stage (Runrun.it's board stage id; its API still calls it `task_status_id`). */
  task_status_id: z.number().int().nullable(),
  team_id: z.number().int().nullable(),
  automatic_time: seconds,
  manual_time: seconds,
  time: seconds,
});
export type ReportRow = z.output<typeof reportRow>;

export const reportAnswer = z.object({
  result: z.array(reportRow),
  others: z.array(z.unknown()).optional(),
});
