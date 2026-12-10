import { ciVarchar as varchar } from './columns.js';
// Time records (spec §5 "work periods", §15, §24): what each person worked on each task.
//
// One row per stretch of time one person spent on one task, on one day of the company's time zone:
// - `timer`: the play/pause timer. `started_at` and `ended_at` are the clock times; `ended_at` is
//   null while it runs. A stretch that crosses midnight is split into one row per day when it
//   stops (`splitAtMidnights` in @rr/shared), so every row belongs to exactly one `worked_on`.
// - `manual`: time a person added (or, negative, removed) by hand in Ajustar: a day and a duration,
//   no clock times. Never clipped by a schedule (spec §15).
// - `imported`: Runrun.it's time (spec §10). Since `pnpm time:reimport` (2026-12-10), the lines of
//   Runrun.it's Timesheet: per person, task, day and stage, its timer's seconds (note "Runrun.it:
//   tempo automático") and the seconds typed by hand, negative when typed off. No clock times.
// Each assignee's time is their own row; a task's total is the sum of everyone's.
// What happens on delete (spec §28): the entries go with their task; a removed stage leaves them
// without one.
import { timeEntrySources } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { check, date, index, integer as int, pgEnum, pgTable, unique } from 'drizzle-orm/pg-core';
import { boardStages } from './boards.js';
import { at, id, timestamps, ulid } from './columns.js';
import { companyId, users } from './org.js';
import { tasks } from './tasks.js';

export const timeEntriesSourceEnum = pgEnum('time_entries_source', timeEntrySources);

export const timeEntries = pgTable(
  'time_entries',
  {
    id: id(),
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    source: timeEntriesSourceEnum('source').notNull(),
    /** Null for manual and imported time. */
    startedAt: at('started_at'),
    /** Null while the timer runs; also null for manual and imported time. */
    endedAt: at('ended_at'),
    /** The day the time belongs to, in the company's time zone. */
    workedOn: date('worked_on', { mode: 'string' }).notNull(),
    /** Whole seconds; 0 while the timer runs. Negative only for typed or imported time taken off. */
    durationSeconds: int('duration_seconds').notNull(),
    /** The stage the task was in (spec §19: time is recorded per stage). */
    stageId: ulid('stage_id').references(() => boardStages.id, { onDelete: 'set null' }),
    /** Why time was added or removed by hand ("Esquecimento"); null when nobody said. */
    note: varchar('note', { length: 500 }),
    /**
     * The person, while this is their running timer; null otherwise. Computed by PostgreSQL. Its
     * unique key is the rule "one counting task per person" (spec §15): a second running timer
     * cannot be written, whatever tab or device tries.
     */
    runningUserId: ulid('running_user_id').generatedAlwaysAs(
      sql`(case when source = 'timer' and ended_at is null then user_id end)`,
    ),
    ...timestamps(),
  },
  (t) => [
    unique('time_entries_running_user_unique').on(t.runningUserId),
    index('time_entries_task_user_idx').on(t.taskId, t.userId),
    index('time_entries_user_worked_on_idx').on(t.userId, t.workedOn),
    // "Atividade" of the project, client and task lists: the time of the last 7 days only.
    index('time_entries_worked_on_idx').on(t.workedOn, t.taskId),
    // A task's time worked, summed from the index alone (the lists' hours and Progresso).
    index('time_entries_task_duration_idx').on(t.taskId, t.durationSeconds),
    check(
      'time_entries_timer_has_start_check',
      sql`${t.source} <> 'timer' or ${t.startedAt} is not null`,
    ),
    check(
      'time_entries_ended_after_start_check',
      sql`${t.endedAt} is null or ${t.endedAt} >= ${t.startedAt}`,
    ),
    // Negative seconds take time off: typed here (Ajustar) or typed off in Runrun.it and imported
    // as its Timesheet lists it (pnpm time:reimport, 2026-12-10). The timer never counts back.
    check(
      'time_entries_negative_not_timer_check',
      sql`${t.durationSeconds} >= 0 or ${t.source} <> 'timer'`,
    ),
  ],
);
