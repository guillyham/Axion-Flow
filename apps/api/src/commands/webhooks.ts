// Webhook configuration is audited without copying signing secrets or URL query tokens into events.
// A signing secret belongs to the receiver it was shown for: moving a webhook to another URL makes
// a new one, returned once, so the old receiver cannot sign messages the new one would trust.
import { createHash, randomBytes } from 'node:crypto';
import { canSeeWebhook, webhooks, webhookDeliveries } from '@rr/db';
import {
  AppError,
  createWebhookBody,
  idInput,
  newId,
  updateWebhookBody,
  webhookUrlAllowed,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { encryptSecret, secretContext } from '../secrets.js';
import { defineCommand } from './bus.js';
import { assertCan } from './permissions.js';
import { assertMayDeliverAs } from './webhook-bots.js';

const destinationHash = (url: string) => createHash('sha256').update(url).digest('hex');
const badUrl = () =>
  new AppError('validation', 400, {
    issues: [{ path: 'url', message: 'Use HTTPS; localhost HTTP is limited to development' }],
  });

function newSigningSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function createWebhook(secretsKey: string | null, nodeEnv: string) {
  return defineCommand({
    name: 'integrations.createWebhook',
    input: createWebhookBody,
    async run(tx, ctx, input, io) {
      await assertCan(tx, ctx.actor, 'integrations.webhooks');
      if (!secretsKey) throw new AppError('secrets_key_missing', 503);
      if (!webhookUrlAllowed(input.url, nodeEnv)) throw badUrl();
      const bot = await assertMayDeliverAs(tx, ctx.actor, input.botUserId);
      const id = newId();
      const signingSecret = newSigningSecret();
      await tx.insert(webhooks).values({
        id,
        companyId: ctx.actor.companyId,
        ...input,
        botUserId: bot.id,
        signingSecretEncrypted: encryptSecret(
          signingSecret,
          secretsKey,
          secretContext.webhookSigningSecret(id),
        ),
        isActive: true,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      });
      io.emit({
        type: 'webhook.created',
        entityType: 'webhook',
        entityId: id,
        payload: {
          after: {
            name: input.name,
            botUserId: bot.id,
            eventTypes: input.eventTypes,
            isActive: true,
            destinationHash: destinationHash(input.url),
          },
        },
      });
      return { id, signingSecret };
    },
  });
}

/** The webhook after the change; `signingSecret` only when a URL change made a new one. */
export type UpdatedWebhook = typeof webhooks.$inferSelect & { signingSecret?: string };

export function updateWebhook(secretsKey: string | null, nodeEnv: string) {
  return defineCommand({
    name: 'integrations.updateWebhook',
    input: z.strictObject({ id: idInput, changes: updateWebhookBody }),
    async run(tx, ctx, input, io): Promise<UpdatedWebhook> {
      if (!(await canSeeWebhook(tx, ctx.actor, input.id))) throw new AppError('not_found', 404);
      await assertCan(tx, ctx.actor, 'integrations.webhooks');
      const [current] = await tx
        .select()
        .from(webhooks)
        .where(eq(webhooks.id, input.id))
        .for('update');
      if (!current) throw new AppError('not_found', 404);
      const changes = { ...input.changes };
      if (changes.url && !webhookUrlAllowed(changes.url, nodeEnv)) throw badUrl();
      // Another bot, or another URL for the same one: the person making the change must qualify
      // for the bot it will deliver as (webhook-bots.ts). A rename or a pause asks nothing more.
      const botChanges = changes.botUserId !== undefined && changes.botUserId !== current.botUserId;
      const urlChanges = changes.url !== undefined && changes.url !== current.url;
      if (botChanges || urlChanges) {
        const bot = await assertMayDeliverAs(tx, ctx.actor, changes.botUserId ?? current.botUserId);
        changes.botUserId = bot.id;
      }
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const key of ['name', 'botUserId', 'eventTypes', 'isActive'] as const) {
        if (
          changes[key] !== undefined &&
          JSON.stringify(changes[key]) !== JSON.stringify(current[key])
        ) {
          before[key] = current[key];
          after[key] = changes[key];
        }
      }
      let signingSecret: string | undefined;
      const rotated: { signingSecretEncrypted?: string } = {};
      if (changes.url !== undefined && changes.url !== current.url) {
        if (!secretsKey) throw new AppError('secrets_key_missing', 503);
        before.destinationHash = destinationHash(current.url);
        after.destinationHash = destinationHash(changes.url);
        signingSecret = newSigningSecret();
        rotated.signingSecretEncrypted = encryptSecret(
          signingSecret,
          secretsKey,
          secretContext.webhookSigningSecret(current.id),
        );
      }
      if (!Object.keys(after).length) return current;
      await tx
        .update(webhooks)
        .set({ ...changes, ...rotated, updatedAt: ctx.now })
        .where(eq(webhooks.id, current.id));
      io.emit({
        type: 'webhook.updated',
        entityType: 'webhook',
        entityId: current.id,
        payload: {
          before,
          after,
          ...(signingSecret === undefined ? {} : { signingSecretRotated: true }),
        },
      });
      return {
        ...current,
        ...changes,
        ...rotated,
        ...(signingSecret === undefined ? {} : { signingSecret }),
      };
    },
  });
}

export const retryWebhookDelivery = defineCommand({
  name: 'integrations.retryWebhookDelivery',
  input: z.strictObject({ id: idInput, deliveryId: idInput }),
  async run(tx, ctx, input, io) {
    if (!(await canSeeWebhook(tx, ctx.actor, input.id))) throw new AppError('not_found', 404);
    await assertCan(tx, ctx.actor, 'integrations.webhooks');
    const [delivery] = await tx
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.id, input.deliveryId),
          eq(webhookDeliveries.webhookId, input.id),
          eq(webhookDeliveries.companyId, ctx.actor.companyId),
        ),
      )
      .for('update');
    if (!delivery) throw new AppError('not_found', 404);
    if (
      delivery.status === 'queued' ||
      (delivery.status === 'sending' && delivery.leaseUntil && delivery.leaseUntil > ctx.now)
    )
      throw new AppError('conflict', 409);
    await tx
      .update(webhookDeliveries)
      .set({
        status: 'queued',
        cycleAttempts: 0,
        nextAttemptAt: ctx.now,
        leaseUntil: null,
        attemptToken: null,
        completedAt: null,
        lastError: null,
        updatedAt: ctx.now,
      })
      .where(eq(webhookDeliveries.id, delivery.id));
    io.emit({
      type: 'webhook.delivery_retried',
      entityType: 'webhook',
      entityId: delivery.webhookId,
      payload: { deliveryId: delivery.id, eventId: delivery.eventId },
    });
  },
});
