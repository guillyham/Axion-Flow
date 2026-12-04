// Files on tasks and on their comments (spec §21). The bytes are written to disk by the route
// (files/store.ts) before the command runs; the command checks who may and writes the row and
// its event. An attachment is visible exactly when its task is (`visibility.ts`, kind
// `attachment`).
//
// Who: whoever sees the task and may write tasks (not guests) uploads; only people (a file always
// has a person as uploader). The uploader or a company admin deletes the row for good (spec §28);
// the worker removes the bytes after commit, once no copy uses them.
import { assertCanSee, attachments, externalRefs, taskComments, tasks, type Tx } from '@rr/db';
import {
  AppError,
  ATTACHMENT_NAME_MAX,
  attachmentLimitBytes,
  idInput,
  MAX_ATTACHMENT_BYTES,
  newId,
  TASK_NUMBER_MAX,
  type Actor,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { isAdministrator } from './permissions.js';
import { assertCanWriteTask, visibleTaskByNumber } from './tasks.js';

export type AttachmentRow = typeof attachments.$inferSelect;

/** The person acting: files and comments always have a person behind them. */
export function personOf(actor: Actor, what = 'Only people upload files'): string {
  if (actor.kind !== 'user' || actor.userId === null) {
    throw new AppError('forbidden', 403, undefined, what);
  }
  return actor.userId;
}

/**
 * Whether the actor may upload to the task numbered `number`, checked before the bytes are
 * read, so nothing is written to disk for a task the actor does not see (404) or may not write
 * (403). The command checks all of it again.
 */
export async function assertCanUpload(tx: Tx, actor: Actor, number: number): Promise<void> {
  const task = await visibleTaskByNumber(tx, actor, number);
  await assertCanWriteTask(tx, actor, task);
  personOf(actor);
}

/**
 * Records a file already written to disk as an attachment of the task numbered `number`, or of
 * one of its comments (`commentId`: the actor's own comment on that task; someone else's →
 * `forbidden`, not on the task or deleted → `invalid_comment`). Emits `attachment.created`.
 */
export const createAttachment = defineCommand({
  name: 'attachments.create',
  input: z.strictObject({
    number: z.number().int().positive().max(TASK_NUMBER_MAX),
    commentId: idInput.nullable(),
    fileKey: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/),
    fileName: z.string().min(1).max(ATTACHMENT_NAME_MAX),
    contentType: z.string().min(1).max(255),
    sizeBytes: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
  }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const found = await visibleTaskByNumber(tx, actor, input.number);
    await assertCanWriteTask(tx, actor, found);
    const uploadedBy = personOf(actor);
    const maxBytes = attachmentLimitBytes(input.fileName, input.contentType);
    if (input.sizeBytes > maxBytes) throw new AppError('file_too_large', 413, { maxBytes });
    const [task] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, found.id))
      .for('share');
    if (!task) throw new AppError('not_found', 404);

    if (input.commentId !== null) {
      const [comment] = await tx
        .select()
        .from(taskComments)
        .where(
          and(eq(taskComments.id, input.commentId), eq(taskComments.companyId, actor.companyId)),
        )
        .for('share');
      if (!comment || comment.taskId !== task.id) {
        throw new AppError('invalid_comment', 422, { commentId: input.commentId });
      }
      if (comment.authorId !== uploadedBy) {
        throw new AppError('forbidden', 403, undefined, 'Only the author adds files to a comment');
      }
    }

    const row: AttachmentRow = {
      id: newId(),
      companyId: actor.companyId,
      taskId: task.id,
      commentId: input.commentId,
      fileKey: input.fileKey,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      uploadedBy,
      createdAt: ctx.now,
    };
    await tx.insert(attachments).values(row);
    io.emit({
      type: 'attachment.created',
      entityType: 'attachment',
      entityId: row.id,
      payload: {
        after: {
          taskId: row.taskId,
          commentId: row.commentId,
          fileKey: row.fileKey,
          fileName: row.fileName,
          contentType: row.contentType,
          sizeBytes: row.sizeBytes,
          uploadedBy: row.uploadedBy,
        },
      },
    });
    return row;
  },
});

/**
 * For a new comment (`comments.create`): puts the files `ids` on the comment `commentId`, and,
 * when the comment is copied to the main task, puts a copy of each (same `fileKey`) on the copy
 * `copy`. Each file must be the author's own upload to the same task and not on a
 * comment yet; the first that is not → `invalid_attachment` (422) with `details.attachmentId`.
 * Returns the files' ids and the copies' ids, oldest first. Emits nothing: the comments'
 * `comment.created` events name them.
 */
export async function attachToComment(
  tx: Tx,
  actor: Actor,
  ids: string[],
  comment: { id: string; taskId: string; authorId: string },
  copy: { id: string; taskId: string; createdAt: Date } | null,
): Promise<{ attached: string[]; copies: string[] }> {
  if (ids.length === 0) return { attached: [], copies: [] };
  const rows = await tx
    .select()
    .from(attachments)
    .where(and(eq(attachments.companyId, actor.companyId), inArray(attachments.id, ids)))
    .for('update');
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const id of ids) {
    const row = byId.get(id);
    if (
      !row ||
      row.taskId !== comment.taskId ||
      row.uploadedBy !== comment.authorId ||
      row.commentId !== null
    ) {
      throw new AppError('invalid_attachment', 422, { attachmentId: id });
    }
  }
  const ordered = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
  await tx.update(attachments).set({ commentId: comment.id }).where(inArray(attachments.id, ids));

  const copies: AttachmentRow[] =
    copy === null
      ? []
      : ordered.map((row) => ({
          ...row,
          id: newId(),
          taskId: copy.taskId,
          commentId: copy.id,
          createdAt: copy.createdAt,
        }));
  if (copies.length > 0) await tx.insert(attachments).values(copies);
  return { attached: ordered.map((row) => row.id), copies: copies.map((row) => row.id) };
}

/**
 * Deletes an attachment for good (spec §28). Input: `{ id }`. Not visible → `not_found`; neither
 * its uploader nor a company admin → `forbidden`. Emits `attachment.deleted` with its file key:
 * the worker removes the bytes after commit unless a copy still uses them.
 */
export const deleteAttachment = defineCommand({
  name: 'attachments.delete',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    await assertCanSee('attachment', tx, actor, input.id);
    const [row] = await tx
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, input.id), eq(attachments.companyId, actor.companyId)))
      .for('update');
    if (!row) throw new AppError('not_found', 404);
    const isUploader = actor.kind === 'user' && actor.userId === row.uploadedBy;
    if (!isUploader && !(await isAdministrator(tx, actor))) {
      throw new AppError('forbidden', 403, undefined, 'Only the uploader or an admin deletes it');
    }
    await tx.delete(externalRefs).where(eq(externalRefs.internalId, row.id));
    await tx.delete(attachments).where(eq(attachments.id, row.id));
    io.emit({
      type: 'attachment.deleted',
      entityType: 'attachment',
      entityId: row.id,
      payload: { taskId: row.taskId, fileKey: row.fileKey },
    });
    return row;
  },
});
