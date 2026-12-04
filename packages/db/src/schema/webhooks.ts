import { ciVarchar as varchar } from './columns.js';
// Webhook configuration and durable delivery state. Secrets and response bodies never enter history.
import { index, integer as int, jsonb as json, pgEnum, pgTable, unique } from 'drizzle-orm/pg-core';
import { boolean } from 'drizzle-orm/pg-core';
import { at, id, timestamps, ulid } from './columns.js';
import { companyId, users } from './org.js';
import { events } from './events.js';

export const webhooks = pgTable(
  'webhooks',
  {
    id: id(),
    companyId: companyId(),
    name: varchar('name', { length: 255 }).notNull(),
    url: varchar('url', { length: 2048 }).notNull(),
    botUserId: ulid('bot_user_id')
      .notNull()
      .references(() => users.id),
    eventTypes: json('event_types').$type<string[]>().notNull(),
    signingSecretEncrypted: varchar('signing_secret_encrypted', { length: 512 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps(),
  },
  (table) => [index('webhooks_company_active_idx').on(table.companyId, table.isActive)],
);

export const webhookDeliveriesStatusEnum = pgEnum('webhook_deliveries_status', [
  'queued',
  'sending',
  'succeeded',
  'failed',
  'skipped',
]);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: id(),
    companyId: companyId(),
    webhookId: ulid('webhook_id')
      .notNull()
      .references(() => webhooks.id),
    eventId: ulid('event_id')
      .notNull()
      .references(() => events.id),
    status: webhookDeliveriesStatusEnum('status').notNull().default('queued'),
    attempts: int('attempts').notNull().default(0),
    /** Manual retry starts a new six-attempt cycle without losing the lifetime attempt count. */
    cycleAttempts: int('cycle_attempts').notNull().default(0),
    nextAttemptAt: at('next_attempt_at').notNull(),
    leaseUntil: at('lease_until'),
    attemptToken: ulid('attempt_token'),
    lastStatusCode: int('last_status_code'),
    lastError: varchar('last_error', { length: 500 }),
    completedAt: at('completed_at'),
    ...timestamps(),
  },
  (table) => [
    unique('webhook_deliveries_event_unique').on(table.webhookId, table.eventId),
    index('webhook_deliveries_due_idx').on(table.status, table.nextAttemptAt),
    index('webhook_deliveries_company_hook_idx').on(
      table.companyId,
      table.webhookId,
      table.createdAt,
    ),
  ],
);
