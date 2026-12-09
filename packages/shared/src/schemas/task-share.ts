// Compartilhar (owner request 2026-12-09): someone who sees a task sends it, with an optional note,
// to other people of the company. The task lands in each receiver's own tabs and glows there until
// they open it. A share grants nothing by itself: someone who cannot see the task becomes its
// follower, and only after the sender agreed (`addAsFollowers`).
import { z } from 'zod';
import { idInput, isoDateTime } from './common.js';
import { multilineTextInput } from '../text.js';

/** The longest note a share may carry. */
export const TASK_SHARE_NOTE_MAX = 500;

/** The most people one share may go to. */
export const MAX_SHARE_RECEIVERS = 50;

/**
 * `POST /tasks/:number/shares`. `note`: empty or blank means none. `addAsFollowers`: the sender
 * agreed that whoever cannot see the task becomes its follower; without it such people are a 409
 * `needs_followers`.
 */
export const shareTaskBody = z.strictObject({
  userIds: z
    .array(idInput)
    .min(1)
    .max(MAX_SHARE_RECEIVERS)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'Each person once' }),
  note: multilineTextInput({ min: 0, max: TASK_SHARE_NOTE_MAX }).nullable().optional(),
  addAsFollowers: z.boolean().optional(),
});
export type ShareTaskBody = z.infer<typeof shareTaskBody>;

/** The answer to a share: each receiver, and whether the share made them a follower. */
export const shareTaskResponse = z.object({
  sharedWith: z.array(
    z.object({ id: z.string(), name: z.string(), addedAsFollower: z.boolean() }),
  ),
});
export type ShareTaskResponse = z.infer<typeof shareTaskResponse>;

/**
 * One person the task may be shared with (`GET /tasks/:number/share-people`): every active person
 * of the company but the asker. `seesTask`: whether they see it now; the others would become
 * followers.
 */
export const sharePersonResponse = z.object({
  id: z.string(),
  name: z.string(),
  seesTask: z.boolean(),
});
export const sharePeopleResponse = z.object({ items: z.array(sharePersonResponse) });
export type SharePersonResponse = z.infer<typeof sharePersonResponse>;
export type SharePeopleResponse = z.infer<typeof sharePeopleResponse>;

/**
 * A tab someone shared with the person that they have not opened yet (`/auth/me` `sharedTabs`):
 * the newest share of that task. `sharedBy` is null when the sender is gone.
 */
export const sharedTabResponse = z.object({
  taskNumber: z.number().int(),
  sharedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  note: z.string().nullable(),
  sharedAt: isoDateTime,
});
export type SharedTabResponse = z.infer<typeof sharedTabResponse>;
