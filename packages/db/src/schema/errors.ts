import { ciChar as char, ciText as text, ciVarchar as varchar } from './columns.js';
// The error registry (packages/shared/src/schemas/error-report.ts): every error people run into,
// recorded by itself, so the team can improve the system as it is used.
//
// - `error_groups`: one row per distinct error, found by its fingerprint (a SHA-256 of the company,
//   kind, message, top stack frame and route). It counts how often the error happened and to how
//   many people, and holds the status an admin gives it.
// - `error_occurrences`: each time it happened, with the stack and where. Only the newest
//   `ERROR_OCCURRENCES_KEPT` of a group are kept, so a loop of errors cannot fill the database.
// - `error_group_users`: who ran into each group, so `user_count` stays exact when old
//   occurrences are removed.
// Nothing here holds a request body, a password, a token or a cookie.
import { errorGroupStatuses, errorKinds } from '@rr/shared';
import {
  index,
  integer as int,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  unique,
} from 'drizzle-orm/pg-core';
import { at, id, timestamps, ulid } from './columns.js';
import { companyId, users } from './org.js';

export const errorGroupsKindEnum = pgEnum('error_groups_kind', errorKinds);
export const errorGroupsStatusEnum = pgEnum('error_groups_status', errorGroupStatuses);

export const errorGroups = pgTable(
  'error_groups',
  {
    id: id(),
    companyId: companyId(),
    /** SHA-256, in hex, of the company and `fingerprintSource` (@rr/shared). */
    fingerprint: char('fingerprint', { length: 64 }).notNull(),
    kind: errorGroupsKindEnum('kind').notNull(),
    /** The message of the first occurrence (they all share it). */
    message: varchar('message', { length: 1000 }).notNull(),
    /** The first frame of the stack, or null when there was no stack. */
    topFrame: varchar('top_frame', { length: 500 }),
    /** The API route (`/api/v1/tasks/:number`) or the page (`/tasks/:number`). */
    route: varchar('route', { length: 1000 }).notNull(),
    status: errorGroupsStatusEnum('status').notNull().default('open'),
    firstSeenAt: at('first_seen_at').notNull(),
    lastSeenAt: at('last_seen_at').notNull(),
    occurrenceCount: int('occurrence_count').notNull().default(0),
    userCount: int('user_count').notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    unique('error_groups_fingerprint_unique').on(t.fingerprint),
    index('error_groups_company_last_seen_idx').on(t.companyId, t.lastSeenAt),
    index('error_groups_company_count_idx').on(t.companyId, t.occurrenceCount),
  ],
);

export const errorOccurrences = pgTable(
  'error_occurrences',
  {
    id: id(),
    companyId: companyId(),
    groupId: ulid('group_id')
      .notNull()
      .references(() => errorGroups.id, { onDelete: 'cascade' }),
    /** Who ran into it; null when nobody was signed in (the login screen, a failed sign-in). */
    userId: ulid('user_id').references(() => users.id),
    occurredAt: at('occurred_at').notNull(),
    /** This occurrence's message. */
    message: varchar('message', { length: 1000 }).notNull(),
    stack: text('stack'),
    /** The page or API path it happened on, without query (`/tasks/123`). */
    path: varchar('path', { length: 1000 }).notNull(),
    /** For the API's errors and failed API calls: the HTTP method and status. */
    method: varchar('method', { length: 10 }),
    statusCode: smallint('status_code'),
    /** The API's request id, to find the request in the server log. */
    requestId: varchar('request_id', { length: 100 }),
    userAgent: varchar('user_agent', { length: 500 }),
    /** The web app's build (`RR_BUILD`), or null for the API's own errors. */
    appBuild: varchar('app_build', { length: 100 }),
    /** What the person said they were doing ("Reportar problema"), or null. */
    note: varchar('note', { length: 1000 }),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    index('error_occurrences_group_occurred_idx').on(t.groupId, t.occurredAt),
    index('error_occurrences_user_occurred_idx').on(t.userId, t.occurredAt),
  ],
);

export const errorGroupUsers = pgTable(
  'error_group_users',
  {
    groupId: ulid('group_id')
      .notNull()
      .references(() => errorGroups.id, { onDelete: 'cascade' }),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    createdAt: at('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] })],
);
