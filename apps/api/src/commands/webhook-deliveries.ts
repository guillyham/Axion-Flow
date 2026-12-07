// Durable webhook bookkeeping uses the command bus; leases fence stale workers and keep retries bounded.
// A webhook has at most one attempt in flight: while one of its deliveries holds a live lease, its
// other deliveries wait, so a receiver that never answers holds one worker lane, not all of them.
import { events, users, webhooks, webhookDeliveries } from '@rr/db';
import { AppError, idInput, newId } from '@rr/shared';
import { and, asc, eq, isNull, lte, not, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type Emit } from './bus.js';
import { changedFields } from './changes.js';

type Delivery = typeof webhookDeliveries.$inferSelect;
type State = Pick<
  Delivery,
  'status' | 'attempts' | 'cycleAttempts' | 'lastStatusCode' | 'lastError'
>;
function emitChange(emit: Emit, before: Delivery, after: Partial<State>) {
  const change = changedFields(before, after);
  if (change.changed)
    emit({
      type: 'webhook.delivery_updated',
      entityType: 'webhook',
      entityId: before.webhookId,
      payload: {
        deliveryId: before.id,
        eventId: before.eventId,
        before: change.before,
        after: change.after,
      },
    });
}
export function webhookDue(now: Date) {
  return or(
    and(eq(webhookDeliveries.status, 'queued'), lte(webhookDeliveries.nextAttemptAt, now)),
    and(
      eq(webhookDeliveries.status, 'sending'),
      or(isNull(webhookDeliveries.leaseUntil), lte(webhookDeliveries.leaseUntil, now)),
    ),
  );
}

/** Another delivery of the same webhook is being sent right now (its lease is still live). */
function webhookBusy(now: Date) {
  return sql`exists (
    select 1 from webhook_deliveries as busy
    where busy.webhook_id = ${webhookDeliveries.webhookId}
      and busy.id <> ${webhookDeliveries.id}
      and busy.status = 'sending'
      and busy.lease_until > ${now.toISOString()}::timestamptz
  )`;
}

/** Due, and its webhook has no other attempt in flight. */
export function webhookClaimable(now: Date) {
  return and(webhookDue(now), not(webhookBusy(now)));
}

export const enqueueWebhookDelivery = defineCommand({
  name: 'webhooks.enqueueDelivery',
  input: z.strictObject({ webhookId: idInput, eventId: idInput }),
  async run(tx, ctx, input, io) {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);
    const [hook] = await tx
      .select()
      .from(webhooks)
      .where(
        and(
          eq(webhooks.id, input.webhookId),
          eq(webhooks.companyId, ctx.actor.companyId),
          eq(webhooks.isActive, true),
        ),
      )
      .for('update');
    if (!hook) return null;
    const [event] = await tx
      .select()
      .from(events)
      .where(and(eq(events.id, input.eventId), eq(events.companyId, ctx.actor.companyId)));
    if (!event || !hook.eventTypes.includes(event.type) || event.occurredAt < hook.createdAt)
      return null;
    const [owner] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, hook.botUserId),
          eq(users.companyId, ctx.actor.companyId),
          eq(users.isBot, true),
          eq(users.isActive, true),
        ),
      );
    if (!owner) return null;
    const [existing] = await tx
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(
        and(eq(webhookDeliveries.webhookId, hook.id), eq(webhookDeliveries.eventId, event.id)),
      );
    if (existing) return existing.id;
    const id = newId();
    await tx.insert(webhookDeliveries).values({
      id,
      companyId: ctx.actor.companyId,
      webhookId: hook.id,
      eventId: event.id,
      status: 'queued',
      attempts: 0,
      cycleAttempts: 0,
      nextAttemptAt: ctx.now,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    io.emit({
      type: 'webhook.delivery_queued',
      entityType: 'webhook',
      entityId: hook.id,
      payload: { deliveryId: id, eventId: event.id },
    });
    return id;
  },
});

export const claimWebhookDelivery = defineCommand({
  name: 'webhooks.claimDelivery',
  input: z.strictObject({}),
  async run(tx, ctx, _input, io) {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);
    const [delivery] = await tx
      .select()
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.companyId, ctx.actor.companyId), webhookClaimable(ctx.now)))
      .orderBy(asc(webhookDeliveries.nextAttemptAt), asc(webhookDeliveries.id))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!delivery) return null;
    // Two lanes may pick two deliveries of one webhook at once: the webhook's row orders them, and
    // the second sees the first's committed lease and leaves its delivery for later.
    await tx
      .select({ id: webhooks.id })
      .from(webhooks)
      .where(eq(webhooks.id, delivery.webhookId))
      .for('update');
    const [busy] = await tx
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.id, delivery.id), webhookBusy(ctx.now)));
    if (busy) return null;
    if (delivery.cycleAttempts >= 6) {
      const state = { status: 'failed' as const, lastError: 'attempt_limit' };
      await tx
        .update(webhookDeliveries)
        .set({
          ...state,
          leaseUntil: null,
          attemptToken: null,
          completedAt: ctx.now,
          updatedAt: ctx.now,
        })
        .where(eq(webhookDeliveries.id, delivery.id));
      emitChange(io.emit, delivery, state);
      return null;
    }
    const claimed = {
      ...delivery,
      status: 'sending' as const,
      attempts: delivery.attempts + 1,
      cycleAttempts: delivery.cycleAttempts + 1,
      attemptToken: newId(),
      leaseUntil: new Date(ctx.now.getTime() + 30_000),
    };
    await tx
      .update(webhookDeliveries)
      .set({
        status: claimed.status,
        attempts: claimed.attempts,
        cycleAttempts: claimed.cycleAttempts,
        attemptToken: claimed.attemptToken,
        leaseUntil: claimed.leaseUntil,
        updatedAt: ctx.now,
      })
      .where(eq(webhookDeliveries.id, delivery.id));
    emitChange(io.emit, delivery, {
      status: claimed.status,
      attempts: claimed.attempts,
      cycleAttempts: claimed.cycleAttempts,
    });
    return claimed;
  },
});

export const finishWebhookAttempt = defineCommand({
  name: 'webhooks.finishAttempt',
  input: z.strictObject({
    id: idInput,
    attemptToken: idInput,
    status: z.enum(['queued', 'succeeded', 'failed', 'skipped']),
    nextAttemptAt: z.date(),
    lastStatusCode: z.number().int().min(0).max(599).nullable(),
    lastError: z.string().max(500).nullable(),
  }),
  async run(tx, ctx, input, io) {
    if (ctx.actor.kind !== 'system') throw new AppError('forbidden', 403);
    const [delivery] = await tx
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.id, input.id),
          eq(webhookDeliveries.companyId, ctx.actor.companyId),
        ),
      )
      .for('update');
    if (!delivery || delivery.status !== 'sending' || delivery.attemptToken !== input.attemptToken)
      return false;
    const state = {
      status: input.status,
      lastStatusCode: input.lastStatusCode,
      lastError: input.lastError,
    };
    await tx
      .update(webhookDeliveries)
      .set({
        ...state,
        nextAttemptAt: input.nextAttemptAt,
        leaseUntil: null,
        attemptToken: null,
        completedAt: input.status === 'queued' ? null : ctx.now,
        updatedAt: ctx.now,
      })
      .where(eq(webhookDeliveries.id, delivery.id));
    emitChange(io.emit, delivery, state);
    return true;
  },
});
