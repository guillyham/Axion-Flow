import { z } from 'zod';
import { hasAnyField, idInput, isoDateTime, NO_FIELDS_MESSAGE } from './common.js';
import { attachmentResponse, commentAttachmentIdsInput } from './attachment.js';
import { multilineTextInput } from '../text.js';

/** The longest comment, in characters. */
export const COMMENT_BODY_MAX = 20_000;

/** The most people one comment can mention. */
export const MAX_COMMENT_MENTIONS = 50;

/** A point on an attached image, normalized to its dimensions so it survives resizing. */
export const imageCommentAnchor = z.strictObject({
  attachmentId: idInput,
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});
export type ImageCommentAnchor = z.infer<typeof imageCommentAnchor>;

/**
 * A comment as typed, cleaned as multi-line text (text.ts): line breaks and indentation kept,
 * but not empty or only spaces.
 */
export const commentBodyInput = multilineTextInput({ max: COMMENT_BODY_MAX }).refine(
  (body) => body.trim() !== '',
  'The comment is empty',
);

/**
 * The people @ mentioned, as user ids, in order, each at most once (Decision 5: the client sends
 * them; the server does not read them from the text). Each must see the task, else 422
 * `invalid_mention`.
 */
export const commentMentionsInput = z
  .array(idInput)
  .max(MAX_COMMENT_MENTIONS)
  .refine((ids) => new Set(ids).size === ids.length, 'Each person at most once');

/**
 * `POST /tasks/:number/comments`. `alsoOnMain` ("Adicionar comentário à tarefa principal"): on a
 * follow-up task, put the same comment on the chain's main task too; 422 `no_main_task` on a task
 * without one (or whose main task was deleted). `attachmentIds`: files uploaded beforehand with
 * `POST /tasks/:number/attachments` (same person, same task, not on a comment yet; else 422
 * `invalid_attachment`); with `alsoOnMain` the main task's copy gets copies of them.
 */
export const createCommentBody = z
  .strictObject({
    body: multilineTextInput({ min: 0, max: COMMENT_BODY_MAX }),
    mentions: commentMentionsInput.default([]),
    alsoOnMain: z.boolean().default(false),
    attachmentIds: commentAttachmentIdsInput.default([]),
    imageAnchor: imageCommentAnchor.optional(),
  })
  .refine((comment) => comment.body.trim() !== '' || comment.attachmentIds.length > 0, {
    path: ['body'],
    message: 'The comment is empty',
  });
export type CreateCommentBody = z.input<typeof createCommentBody>;

/** `PATCH /comments/:id`: the author changes the text and/or the mentions (the whole new list). */
export const updateCommentBody = z
  .strictObject({
    body: commentBodyInput.optional(),
    mentions: commentMentionsInput.optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateCommentBody = z.input<typeof updateCommentBody>;

/**
 * Where a copied comment came from and went to (spec §22), the same on both sides: the follow-up
 * task it was written on and the main task it was copied to. Only task numbers, so the side the
 * reader cannot see reveals nothing else.
 */
export const commentCopyResponse = z.object({
  fromTaskNumber: z.number().int(),
  toTaskNumber: z.number().int(),
});
export type CommentCopyResponse = z.infer<typeof commentCopyResponse>;

/**
 * A comment. `copy`: on the original, set while its copy on the main task exists; on the copy,
 * always. `attachments`: the files sent with it, in the order they were given (a copy on the main
 * task carries its own copies of them).
 */
export const commentResponse = z.object({
  id: z.string(),
  author: z.object({ id: z.string(), name: z.string() }),
  body: z.string(),
  mentions: z.array(z.object({ id: z.string(), name: z.string() })),
  createdAt: isoDateTime,
  editedAt: isoDateTime.nullable(),
  copy: commentCopyResponse.nullable(),
  attachments: z.array(attachmentResponse),
  imageAnchor: imageCommentAnchor.optional(),
});
export type CommentResponse = z.infer<typeof commentResponse>;
