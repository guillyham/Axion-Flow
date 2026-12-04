import { ciVarchar as varchar } from './columns.js';
// One saved explanation per person and workday; history stays permanently in events.
import { date, pgTable, primaryKey } from 'drizzle-orm/pg-core';
import { timestamps, ulid } from './columns.js';
import { companyId, users } from './org.js';

export const timeDayJustifications = pgTable(
  'time_day_justifications',
  {
    companyId: companyId(),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    workedOn: date('worked_on', { mode: 'string' }).notNull(),
    reason: varchar('reason', { length: 120 }),
    details: varchar('details', { length: 2000 }).notNull(),
    ...timestamps(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.workedOn] })],
);
