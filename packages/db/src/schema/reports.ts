import { ciVarchar as varchar } from './columns.js';
// What the readable report layer needs besides the `report_*` views themselves (migration 0015,
// docs/database.md). The views are SQL only: Drizzle does not manage them.
import { timestamp, integer as int, pgTable, primaryKey } from 'drizzle-orm/pg-core';

/**
 * Historical offset rows retained for compatibility; PostgreSQL views use native AT TIME ZONE.
 * The archive generator remains in time-zone-offsets.ts for audit fixtures.
 * `starts_at` (inclusive) and `ends_at` (exclusive) are UTC, like every time in the database.
 */
export const timeZoneOffsets = pgTable(
  'time_zone_offsets',
  {
    timeZone: varchar('time_zone', { length: 64 }).notNull(),
    startsAt: timestamp('starts_at', { mode: 'date', precision: 3, withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { mode: 'date', precision: 3, withTimezone: true }).notNull(),
    utcOffsetMinutes: int('utc_offset_minutes').notNull(),
  },
  (t) => [primaryKey({ columns: [t.timeZone, t.startsAt] })],
);
