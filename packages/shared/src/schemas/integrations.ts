// Integration settings share bounded request/response shapes between the API and the modal.
import { z } from 'zod';
import { eventTypes } from '../events.js';
import { idInput, nameInput, isoDateTime } from './common.js';

/** HTTP is only for an explicitly local development receiver; DNS is checked again on delivery. */
export function webhookUrlAllowed(value: string, nodeEnv: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === 'https:') return true;
    return (
      nodeEnv === 'development' &&
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase().replace(/\.$/, ''))
    );
  } catch {
    return false;
  }
}

export const createBotBody = z.strictObject({ name: nameInput, profileId: idInput.optional() });
export const botResponse = z.object({
  id: z.string(),
  username: z.string(),
  name: z.string(),
  profileId: z.string(),
  profileName: z.string(),
  isActive: z.boolean(),
  boardIds: z.array(z.string()),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export const botListResponse = z.object({ items: z.array(botResponse) });
export const createdBotResponse = botResponse.extend({
  credentials: z.object({ appKey: z.string(), userToken: z.string() }),
});
export type BotResponse = z.infer<typeof botResponse>;
export type CreatedBotResponse = z.infer<typeof createdBotResponse>;

// These entities have visibility-checked public API projections. Security/session events are excluded.
export const WEBHOOK_EVENT_TYPES = eventTypes.filter((type) =>
  ['task.', 'board.', 'project.', 'client.', 'comment.', 'attachment.'].some((prefix) =>
    type.startsWith(prefix),
  ),
);
const webhookEvents = z
  .array(z.enum(WEBHOOK_EVENT_TYPES))
  .min(1)
  // Every event once at most: the limit grows with the list.
  .max(WEBHOOK_EVENT_TYPES.length)
  .transform((types) => [...new Set(types)].sort());
export const createWebhookBody = z.strictObject({
  name: nameInput,
  url: z.url().max(2048),
  botUserId: idInput,
  eventTypes: webhookEvents,
});
export const updateWebhookBody = createWebhookBody
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((input) => Object.keys(input).length > 0, 'At least one field is required');
export const webhookResponse = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  botUserId: z.string(),
  botName: z.string(),
  eventTypes: z.array(z.string()),
  isActive: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export const webhookListResponse = z.object({ items: z.array(webhookResponse) });
export const createdWebhookResponse = webhookResponse.extend({ signingSecret: z.string() });
/** A change of URL makes a new signing secret, shown once in this answer. */
export const updatedWebhookResponse = webhookResponse.extend({
  signingSecret: z.string().optional(),
});
/** The active bots the asking person may have a webhook deliver as (no broader than they see). */
export const webhookBotChoicesResponse = z.object({
  items: z.array(z.object({ id: z.string(), name: z.string() })),
});
export const webhookDeliveryResponse = z.object({
  id: z.string(),
  eventId: z.string(),
  eventType: z.string(),
  status: z.enum(['queued', 'sending', 'succeeded', 'failed', 'skipped']),
  attempts: z.number(),
  cycleAttempts: z.number(),
  nextAttemptAt: isoDateTime,
  lastStatusCode: z.number().nullable(),
  lastError: z.string().nullable(),
  completedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type WebhookResponse = z.infer<typeof webhookResponse>;
export type CreatedWebhookResponse = z.infer<typeof createdWebhookResponse>;
export type UpdatedWebhookResponse = z.infer<typeof updatedWebhookResponse>;
export type WebhookBotChoicesResponse = z.infer<typeof webhookBotChoicesResponse>;
export type WebhookDeliveryResponse = z.infer<typeof webhookDeliveryResponse>;
