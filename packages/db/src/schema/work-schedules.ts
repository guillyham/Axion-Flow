import { ciVarchar as varchar } from './columns.js';
// When each person is expected to work (Configurações › Usuários, user request 2026-11-29):
// - `user_work_schedules`: one row per person and weekday: the hours they work that day
//   (`work_minutes`, 0 on a day off), their shift and their lunch break as clock times of the
//   company's day. A person with no rows has the default week (`defaultWorkSchedule` of
//   `@rr/shared`: 8 hours Monday to Friday); setting the week writes all seven rows.
// - `user_time_off`: Férias / folgas, dated periods (both days included) with an optional note.
//   Past periods stay as history.
// Time reports and Eu (hours expected against hours worked) read these later.
import { weekdays } from '@rr/shared';
import {
  date,
  index,
  integer as int,
  pgEnum,
  pgTable,
  primaryKey,
  time,
} from 'drizzle-orm/pg-core';
import { id, timestamps, ulid } from './columns.js';
import { users } from './org.js';

export const userWorkSchedulesWeekdayEnum = pgEnum('user_work_schedules_weekday', weekdays);

export const userWorkSchedules = pgTable(
  'user_work_schedules',
  {
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    /** Stored by name, Monday first, so `ORDER BY weekday` gives the week in order. */
    weekday: userWorkSchedulesWeekdayEnum('weekday').notNull(),
    /** Carga horária: how long the person works that day; 0 on a day off. */
    workMinutes: int('work_minutes').notNull(),
    /** Turno: clock times of the company's day; null on a day off. */
    startsAt: time('starts_at'),
    endsAt: time('ends_at'),
    /** Intervalo de almoço, inside the shift; null when there is none. */
    lunchStartsAt: time('lunch_starts_at'),
    lunchEndsAt: time('lunch_ends_at'),
    ...timestamps(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.weekday] })],
);

export const userTimeOff = pgTable(
  'user_time_off',
  {
    id: id(),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    /** The first and the last day off, both included. */
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    note: varchar('note', { length: 500 }),
    ...timestamps(),
  },
  (t) => [index('user_time_off_user_id_starts_on_idx').on(t.userId, t.startsOn)],
);
