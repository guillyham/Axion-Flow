// Outbox events enqueue quickly. A separate leased runner performs bounded, visibility-checked deliveries.
// It runs several lanes at once, and a webhook never has two attempts in flight
// (webhook-deliveries.ts), so one slow or silent receiver cannot hold every other webhook.
import { setTimeout as delay } from 'node:timers/promises';
import { events, users, webhooks, webhookDeliveries, type Db } from '@rr/db';
import { WEBHOOK_EVENT_TYPES, type Config, type StoredEvent } from '@rr/shared';
import { and, asc, eq, lte } from 'drizzle-orm';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { systemActor } from '@rr/api/src/commands/companies.js';
import {
  claimWebhookDelivery,
  enqueueWebhookDelivery,
  finishWebhookAttempt,
  webhookClaimable,
} from '@rr/api/src/commands/webhook-deliveries.js';
import { decryptSecret, secretContext } from '@rr/api/src/secrets.js';
import type { WebhookProject } from '@rr/api/src/webhooks/project-entity.js';
import type { DispatcherLogger, EventHandler } from './outbox.js';
import { sendWebhook, withinWebhookDeadline } from './webhook-transport.js';

const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 21 * 3600_000];
/** The whole of one attempt: projection, DNS, connection and the receiver's answer. */
const ATTEMPT_DEADLINE_MS = 10_000;
/** Deliveries sent at the same time, each to a different webhook. */
const DELIVERY_LANES = 4;
type Sender = typeof sendWebhook;

export function createWebhookHandler(options: { db: Db; now?: () => Date }): EventHandler {
  return {
    name: 'webhooks',
    async handle(event) {
      if (!WEBHOOK_EVENT_TYPES.includes(event.type)) return;
      // Old files brought in from another system are not somebody adding a file now.
      if (event.type === 'attachment.created' && event.actorType === 'importer') return;
      const hooks = await options.db
        .select({ id: webhooks.id })
        .from(webhooks)
        .innerJoin(users, eq(users.id, webhooks.botUserId))
        .where(
          and(
            eq(webhooks.companyId, event.companyId),
            eq(webhooks.isActive, true),
            eq(users.isActive, true),
            eq(users.isBot, true),
            lte(webhooks.createdAt, event.occurredAt),
          ),
        )
        .orderBy(asc(webhooks.id));
      for (const hook of hooks) {
        await executeCommand(
          options.db,
          {
            actor: systemActor(event.companyId),
            now: options.now?.() ?? new Date(),
            causationId: event.id,
          },
          enqueueWebhookDelivery,
          { webhookId: hook.id, eventId: event.id },
        );
      }
    },
  };
}

export type WebhookDeliveryOptions = {
  db: Db;
  config: Config;
  project: WebhookProject;
  now?: () => Date;
  send?: Sender;
  allowPrivate?: boolean;
  signal?: AbortSignal;
  /** Tests only: a shorter deadline for one attempt. */
  attemptDeadlineMs?: number;
};

export async function deliverNextWebhook(options: WebhookDeliveryOptions): Promise<boolean> {
  const now = options.now ?? (() => new Date());
  const [candidate] = await options.db
    .select({ companyId: webhookDeliveries.companyId })
    .from(webhookDeliveries)
    .where(webhookClaimable(now()))
    .orderBy(asc(webhookDeliveries.nextAttemptAt), asc(webhookDeliveries.id))
    .limit(1);
  if (!candidate) return false;
  const actor = systemActor(candidate.companyId);
  const { result: delivery } = await executeCommand(
    options.db,
    { actor, now: now() },
    claimWebhookDelivery,
    {},
  );
  if (!delivery) return false;
  const [hook] = await options.db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, delivery.webhookId), eq(webhooks.companyId, candidate.companyId)));
  const [event] = await options.db
    .select()
    .from(events)
    .where(and(eq(events.id, delivery.eventId), eq(events.companyId, candidate.companyId)));
  let status: 'queued' | 'succeeded' | 'failed' | 'skipped' = 'failed';
  let lastError: string | null = null;
  let lastStatusCode: number | null = null;
  let nextAttemptAt = now();
  if (!hook?.isActive || !event) {
    status = 'skipped';
    lastError = 'webhook_disabled';
  } else {
    const deadline = AbortSignal.timeout(options.attemptDeadlineMs ?? ATTEMPT_DEADLINE_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    let phase: 'projection' | 'delivery' = 'projection';
    try {
      const projected = await withinWebhookDeadline(
        options.project(event as StoredEvent, hook.botUserId),
        signal,
      );
      if (!projected) {
        status = 'skipped';
        lastError = 'not_visible';
      } else {
        if (!options.config.secretsKey) throw new Error('Webhook secret unavailable');
        const body = JSON.stringify({
          eventId: event.id,
          type: event.type,
          occurredAt: event.occurredAt.toISOString(),
          companyId: event.companyId,
          entityType: event.entityType,
          entityId: event.entityId,
          actor: { kind: event.actorType, id: event.actorId },
          ...projected,
        });
        const secret = decryptSecret(
          hook.signingSecretEncrypted,
          options.config.secretsKey,
          secretContext.webhookSigningSecret(hook.id),
          options.config.previousSecretsKeys,
        );
        phase = 'delivery';
        const response = await withinWebhookDeadline(
          (options.send ?? sendWebhook)({
            url: hook.url,
            body,
            secret,
            deliveryId: delivery.id,
            now,
            allowPrivate: options.allowPrivate ?? false,
            nodeEnv: options.config.nodeEnv,
            signal,
          }),
          signal,
        );
        lastStatusCode = response.statusCode;
        if (response.statusCode >= 200 && response.statusCode < 300) status = 'succeeded';
        else lastError = 'http_status';
      }
    } catch {
      // Never persist raw network/database errors: they can contain URLs or credentials.
      lastError = phase === 'projection' ? 'projection_failed' : 'connection_failed';
    }
    if (status === 'failed' && delivery.cycleAttempts < 6) {
      status = 'queued';
      nextAttemptAt = new Date(now().getTime() + RETRY_DELAYS_MS[delivery.cycleAttempts - 1]!);
    }
  }
  await executeCommand(options.db, { actor, now: now() }, finishWebhookAttempt, {
    id: delivery.id,
    attemptToken: delivery.attemptToken,
    status,
    nextAttemptAt,
    lastStatusCode,
    lastError,
  });
  return true;
}

/** Runs `concurrency` lanes (default 4) until `signal` stops them. */
export async function runWebhookDeliveries(
  options: WebhookDeliveryOptions & {
    signal: AbortSignal;
    logger: DispatcherLogger;
    concurrency?: number;
  },
) {
  const lanes = Array.from({ length: options.concurrency ?? DELIVERY_LANES }, () =>
    runDeliveryLane(options),
  );
  await Promise.all(lanes);
}

async function runDeliveryLane(
  options: WebhookDeliveryOptions & { signal: AbortSignal; logger: DispatcherLogger },
) {
  while (!options.signal.aborted) {
    try {
      if (await deliverNextWebhook(options)) continue;
    } catch {
      options.logger.error('webhook processing interrupted; the lease will be recovered');
    }
    try {
      await delay(1000, undefined, { signal: options.signal });
    } catch {
      /* normal shutdown */
    }
  }
}
