// In-app notifications (spec §26, delivery 1 A6): what the bell lists. The pt-BR sentence for each
// kind ("<Nome> atribuiu você a #N", …) is built by the client from `kind`; the API sends none.
import { z } from 'zod';
import { isoDateTime } from './common.js';
import { pageQuery } from './pagination.js';

/**
 * Why someone is told:
 * - `assigned`: someone put you on a task;
 * - `comment`: someone commented on a task you are assigned to or created;
 * - `mention`: someone @ mentioned you in a comment (instead of `comment`, never both);
 * - `followup_pending`: a task you delivered has a follow-up waiting to be created;
 * - `follower_added`: someone made you a follower of a task (Seguidores);
 * - `urgent`: someone made a task you are assigned to or created urgent;
 * - `shared`: someone shared a task with you (Compartilhar), with their note if any;
 * - `automation`: one of your own automations told you ("Avisar a mim"). One per event and
 *   person, even when two of your rules ask for it.
 * - `board_automation_created`: a board rule created a task (the notification's task) after you
 *   moved a task into its column;
 * - `board_automation_missing_estimate`: a board rule's task, or the one it would have created,
 *   lacks hours from Planejamento (you moved it, or you follow the task it came from);
 * - `board_automation_not_created`: a board rule created nothing (no current sprint, no
 *   permission), for whoever moved the task and whoever saved the rule.
 * The board-rule kinds name the rule in `automation`.
 */
export const notificationKinds = [
  'assigned',
  'comment',
  'mention',
  'followup_pending',
  'follower_added',
  'automation',
  'board_automation_created',
  'board_automation_missing_estimate',
  'board_automation_not_created',
  'urgent',
  'shared',
] as const;
export type NotificationKind = (typeof notificationKinds)[number];

/** `GET /notifications`: paged, newest first; `unread=true` lists only the unread ones. */
export const notificationListQuery = pageQuery.extend({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

/**
 * One notification. `actor`: who did it; null for `followup_pending` (a reminder nobody sent)
 * and for work done by something other than a person. `commentId`: the comment, for `comment`
 * and `mention`.
 */
export const notificationResponse = z.object({
  id: z.string(),
  kind: z.enum(notificationKinds),
  task: z.object({ number: z.number().int(), title: z.string() }),
  actor: z.object({ id: z.string(), name: z.string() }).nullable(),
  commentId: z.string().nullable(),
  /** The rule that told you, for `automation`; its name is null once the rule is deleted. */
  automation: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
  /** The sender's note, for `shared`; null otherwise or without one. */
  note: z.string().nullable(),
  createdAt: isoDateTime,
  readAt: isoDateTime.nullable(),
});
export type NotificationResponse = z.infer<typeof notificationResponse>;

/** A page of notifications, with how many of all the person's notifications are unread. */
export const notificationListResponse = z.object({
  items: z.array(notificationResponse),
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().min(0),
});
export type NotificationListResponse = z.infer<typeof notificationListResponse>;
