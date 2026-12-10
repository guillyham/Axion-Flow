import { index, jsonb as json, pgEnum, pgTable, unique } from 'drizzle-orm/pg-core';
import { notificationKinds } from '@rr/shared';
import { at, id, ulid } from './columns.js';
import { companyId, users } from './org.js';
import { tasks } from './tasks.js';

/**
 * In-app notifications (spec §26, delivery 1 A6), one row per recipient. The worker writes them
 * from events (`notifications.create`); the recipient reads them and marks them read. A row is
 * listed only while its recipient can see the task (`visibility.ts`, kind `notification`).
 * `(event_id, user_id, kind)` is unique, so an event dispatched twice never notifies twice.
 */
export const notificationsKindEnum = pgEnum('notifications_kind', notificationKinds);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    companyId: companyId(),
    /** The recipient. */
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    kind: notificationsKindEnum('kind').notNull(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    /** Who did what is being told; null for a reminder (`followup_pending`) or a non-person. */
    actorId: ulid('actor_id').references(() => users.id),
    /** The event that called for it (no foreign key: `events` stays free of references). */
    eventId: ulid('event_id').notNull(),
    /**
     * `{ commentId }` for comment and mention, `{ followupId }` for followup_pending,
     * `{ automationId }` for automation, `{ note }` for shared (the sender's note), else `{}`.
     */
    data: json('data')
      .$type<{ commentId?: string; followupId?: string; automationId?: string; note?: string }>()
      .notNull(),
    createdAt: at('created_at').notNull(),
    readAt: at('read_at'),
  },
  (t) => [
    unique('notifications_event_user_kind_unique').on(t.eventId, t.userId, t.kind),
    index('notifications_user_id_idx').on(t.userId, t.id),
    index('notifications_user_read_idx').on(t.userId, t.readAt),
  ],
);
