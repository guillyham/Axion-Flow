import { ciVarchar as varchar } from './columns.js';
// Shared holidays and per-person additions; null user_id includes future company members too.
import { boolean, date, index, pgTable } from 'drizzle-orm/pg-core';
import { id, timestamps, ulid } from './columns.js';
import { companies, users } from './org.js';
export const holidays = pgTable(
  'holidays',
  {
    id: id(),
    companyId: ulid('company_id')
      .notNull()
      .references(() => companies.id),
    userId: ulid('user_id').references(() => users.id),
    name: varchar('name', { length: 200 }).notNull(),
    holidayOn: date('holiday_on', { mode: 'string' }).notNull(),
    isAnnual: boolean('is_annual').notNull().default(false),
    ...timestamps(),
  },
  (table) => [
    index('holidays_company_user_day_idx').on(table.companyId, table.userId, table.holidayOn),
  ],
);
