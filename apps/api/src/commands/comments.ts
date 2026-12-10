// Comments on tasks (spec §21), and the copy to the main task of a chain (§22).
//
// A comment is visible exactly when its task is (`visibility.ts`, kind `comment`). Whoever sees
// a task and may write tasks (not guests) comments on it; only the author edits; the author or a
// company admin deletes it, for good, with its files (spec §28). A comment copied to the main task is a second row there with
// `copy_of_comment_id`; the two are written in one transaction and from then on each side is
// edited and deleted on its own.
//
// Locks: the task (shared, so it is not deleted halfway), then its main task (shared), then, for
// an edit or delete, the comment row (update); see the order at the top of bus.ts.
import {
  assertCanSee,
  attachments,
  externalRefs,
  notifications,
  taskComments,
  tasks,
  userCanSeeTask,
  users,
  type Tx,
} from '@rr/db';
import {
  AppError,
  createCommentBody,
  isImageContentType,
  idInput,
  newId,
  TASK_NUMBER_MAX,
  updateCommentBody,
  type Actor,
} from '@rr/shared';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { attachToComment } from './attachments.js';
import { defineCommand, type Emit } from './bus.js';
import { isAdministrator } from './permissions.js';
import { assertCanCommentOn, visibleTaskByNumber } from './tasks.js';

export type CommentRow = typeof taskComments.$inferSelect;

/** The person writing: comments always have a person as author. */
function authorOf(actor: Actor): string {
  if (actor.kind !== 'user' || actor.userId === null) {
    throw new AppError('forbidden', 403, undefined, 'Only people write comments');
  }
  return actor.userId;
}

/**
 * Checks that each of `userIds` may be mentioned on the task: an active person of the actor's
 * company who sees it. The first who may not → `invalid_mention` (422) with `details.userId`;
 * unknown ids and people of other companies are refused the same way.
 */
async function assertCanBeMentioned(tx: Tx, actor: Actor, taskId: string, userIds: string[]) {
  if (userIds.length === 0) return;
  const rows = await tx
    .select({ id: users.id, isActive: users.isActive })
    .from(users)
    .where(and(eq(users.companyId, actor.companyId), inArray(users.id, userIds)));
  const active = new Set(rows.filter((row) => row.isActive).map((row) => row.id));
  for (const userId of userIds) {
    if (!active.has(userId) || !(await userCanSeeTask(tx, actor.companyId, userId, taskId))) {
      throw new AppError('invalid_mention', 422, { userId });
    }
  }
}

/** Who created the comment's task, for the reach of Editar tarefas (reach.ts). */
async function commentedTask(tx: Tx, taskId: string) {
  const [task] = await tx
    .select({ id: tasks.id, createdBy: tasks.createdBy })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (!task) throw new AppError('not_found', 404);
  return task;
}

/** The task row, locked for share, or null when it is gone (deleted meanwhile). */
async function lockTask(tx: Tx, taskId: string) {
  const [row] = await tx
    .select({ id: tasks.id, mainTaskId: tasks.mainTaskId })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .for('share');
  return row ?? null;
}

/**
 * Posts a comment on the task numbered `number`. Input: `{ number }` and `createCommentBody`.
 * For whoever sees the task (else `not_found`) and may write tasks (guests → `forbidden`); the
 * author is the actor's person. Mentions must see the task (`invalid_mention`).
 *
 * `alsoOnMain`: the same comment (author, text, mentions) also goes on the chain's main task, as a
 * row with `copy_of_comment_id`. That happens even when the actor does not see the main task:
 * the copy is part of the chain. No main task (none, or deleted) → `no_main_task` (422).
 *
 * `attachmentIds`: the author's own files uploaded to the task and not on a comment yet
 * (`invalid_attachment` otherwise) go on the comment; a copy gets copies of them (same bytes).
 *
 * Emits `comment.created` for the comment (with `copiedTo` when copied), then for the copy (with
 * `copyOf`); each names its files in `attachmentIds` when it has any. Returns both rows; `copy` is
 * null without `alsoOnMain`.
 */
export const createComment = defineCommand({
  name: 'comments.create',
  input: createCommentBody.safeExtend({ number: z.number().int().positive().max(TASK_NUMBER_MAX) }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const found = await visibleTaskByNumber(tx, actor, input.number);
    await assertCanCommentOn(tx, actor, found);
    const authorId = authorOf(actor);

    const task = await lockTask(tx, found.id);
    if (!task) throw new AppError('not_found', 404);
    await assertCanBeMentioned(tx, actor, task.id, input.mentions);
    if (input.imageAnchor) {
      await assertCanSee('attachment', tx, actor, input.imageAnchor.attachmentId);
      const [image] = await tx
        .select()
        .from(attachments)
        .where(eq(attachments.id, input.imageAnchor.attachmentId))
        .for('share');
      if (!image || image.taskId !== task.id || !isImageContentType(image.contentType)) {
        throw new AppError('invalid_attachment', 422, {
          attachmentId: input.imageAnchor.attachmentId,
        });
      }
    }

    let mainId: string | null = null;
    if (input.alsoOnMain) {
      const main = task.mainTaskId === null ? null : await lockTask(tx, task.mainTaskId);
      if (!main) throw new AppError('no_main_task', 422);
      mainId = main.id;
    }

    const comment: CommentRow = {
      id: newId(),
      companyId: actor.companyId,
      taskId: task.id,
      authorId,
      body: input.body,
      mentions: input.mentions,
      imageAnchor: input.imageAnchor ?? null,
      copyOfCommentId: null,
      createdAt: ctx.now,
      editedAt: null,
    };
    const copy: CommentRow | null =
      mainId === null
        ? null
        : {
            ...comment,
            id: newId(),
            taskId: mainId,
            copyOfCommentId: comment.id,
            imageAnchor: null,
          };
    await tx.insert(taskComments).values(copy ? [comment, copy] : [comment]);
    const files = await attachToComment(tx, actor, input.attachmentIds, comment, copy);

    io.emit({
      type: 'comment.created',
      entityType: 'comment',
      entityId: comment.id,
      payload: {
        ...(copy ? { copiedTo: { commentId: copy.id, taskId: copy.taskId } } : {}),
        after: createdAfter(comment, files.attached),
      },
    });
    if (copy) {
      io.emit({
        type: 'comment.created',
        entityType: 'comment',
        entityId: copy.id,
        payload: {
          copyOf: { commentId: comment.id, taskId: comment.taskId },
          after: createdAfter(copy, files.copies),
        },
      });
    }
    return { comment, copy };
  },
});

function createdAfter(row: CommentRow, attachmentIds: string[]) {
  return {
    taskId: row.taskId,
    authorId: row.authorId,
    body: row.body,
    mentions: row.mentions,
    copyOfCommentId: row.copyOfCommentId,
    ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
    ...(row.imageAnchor ? { imageAnchor: row.imageAnchor } : {}),
  };
}

/** The comment, locked for update, when the actor sees it (else `not_found`). */
async function lockVisibleComment(tx: Tx, actor: Actor, id: string): Promise<CommentRow> {
  await assertCanSee('comment', tx, actor, id);
  const [row] = await tx
    .select()
    .from(taskComments)
    .where(and(eq(taskComments.id, id), eq(taskComments.companyId, actor.companyId)))
    .for('update');
  if (!row) throw new AppError('not_found', 404);
  return row;
}

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * The author changes the text and/or the mentions of a comment. Input: `{ id, changes }`
 * (`updateCommentBody`). Not visible → `not_found`; someone else, admins too → `forbidden`.
 * New mentions must see the task (`invalid_mention`). Only this comment changes, never its copy
 * or original. Emits `comment.edited` with only what changed, and sets `edited_at`; an edit that
 * changes nothing writes and emits nothing.
 */
export const updateComment = defineCommand({
  name: 'comments.update',
  input: z.strictObject({ id: idInput, changes: updateCommentBody }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const row = await lockVisibleComment(tx, actor, input.id);
    // Only the author edits it (below), and only while they may still comment on its task.
    await assertCanCommentOn(tx, actor, await commentedTask(tx, row.taskId));
    if (actor.kind !== 'user' || actor.userId !== row.authorId) {
      throw new AppError('forbidden', 403, undefined, 'Only the author edits a comment');
    }
    const { body, mentions } = input.changes;
    const before: { body?: string; mentions?: string[] } = {};
    const after: { body?: string; mentions?: string[] } = {};
    if (body !== undefined && body !== row.body) {
      before.body = row.body;
      after.body = body;
    }
    if (mentions !== undefined && !sameList(mentions, row.mentions)) {
      await assertCanBeMentioned(tx, actor, row.taskId, mentions);
      before.mentions = row.mentions;
      after.mentions = mentions;
    }
    if (Object.keys(after).length === 0) return row;

    const changed = { ...after, editedAt: ctx.now };
    await tx.update(taskComments).set(changed).where(eq(taskComments.id, row.id));
    io.emit({
      type: 'comment.edited',
      entityType: 'comment',
      entityId: row.id,
      payload: { taskId: row.taskId, before, after },
    });
    return { ...row, ...changed };
  },
});

/**
 * Removes what points at the comment or its files without a foreign key: the notifications about
 * it (`data.commentId`) and the importer's external refs. A notification about a comment is on
 * the comment's task, so the search stays on that task's notifications (its foreign-key index)
 * instead of reading the JSON of every company's.
 */
async function removeUnlinkedReferences(tx: Tx, comment: CommentRow, fileIds: string[]) {
  await tx
    .delete(notifications)
    .where(
      and(
        eq(notifications.companyId, comment.companyId),
        eq(notifications.taskId, comment.taskId),
        eq(sql`(${notifications.data}->>'commentId')`, comment.id),
      ),
    );
  await tx
    .delete(externalRefs)
    .where(
      and(
        eq(externalRefs.companyId, comment.companyId),
        inArray(externalRefs.internalId, [comment.id, ...fileIds]),
      ),
    );
}

/**
 * Deletes a comment for good, with its files and the notifications about it (spec §28). Input:
 * `{ id, scope? }`. Not visible → `not_found`; neither its author nor a company admin → `forbidden`.
 * `scope: 'both'` also deletes its visible copy or original; otherwise that side stays. Emits `attachment.deleted`
 * for each of its files (with the key the worker removes from disk after commit), then
 * `comment.deleted`.
 */
export const deleteComment = defineCommand({
  name: 'comments.delete',
  input: z.strictObject({ id: idInput, scope: z.enum(['here', 'both']).default('here') }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const row = await lockVisibleComment(tx, actor, input.id);
    const isAuthor = actor.kind === 'user' && actor.userId === row.authorId;
    if (!isAuthor && !(await isAdministrator(tx, actor))) {
      throw new AppError('forbidden', 403, undefined, 'Only the author or an admin deletes it');
    }
    const comments = [row];
    if (input.scope === 'both') {
      const originalId = row.copyOfCommentId ?? row.id;
      const related = await tx
        .select({ id: taskComments.id })
        .from(taskComments)
        .where(
          and(
            eq(taskComments.companyId, actor.companyId),
            or(eq(taskComments.id, originalId), eq(taskComments.copyOfCommentId, originalId)),
          ),
        )
        .for('update');
      for (const link of related) {
        if (link.id === row.id) continue;
        const partner = await lockVisibleComment(tx, actor, link.id);
        if (
          !(actor.kind === 'user' && actor.userId === partner.authorId) &&
          !(await isAdministrator(tx, actor))
        ) {
          throw new AppError('forbidden', 403);
        }
        comments.push(partner);
      }
    }
    for (const comment of comments) await deleteCommentWithFiles(tx, io.emit, comment);
    return row;
  },
});

/** Each side has its own files, references and deletion events, even when deleted together. */
async function deleteCommentWithFiles(tx: Tx, emit: Emit, row: CommentRow) {
  const files = await tx
    .select({ id: attachments.id, fileKey: attachments.fileKey })
    .from(attachments)
    .where(eq(attachments.commentId, row.id))
    .for('update');
  await removeUnlinkedReferences(
    tx,
    row,
    files.map((file) => file.id),
  );
  // Its files go with it (`ON DELETE CASCADE`); a copy elsewhere loses the link (`SET NULL`).
  await tx.delete(taskComments).where(eq(taskComments.id, row.id));
  // Each file is a thing of its own in the history: its own deletion event shows it removed in
  // the task log, and gives the worker its key.
  for (const file of files) {
    emit({
      type: 'attachment.deleted',
      entityType: 'attachment',
      entityId: file.id,
      payload: { taskId: row.taskId, fileKey: file.fileKey },
    });
  }
  emit({
    type: 'comment.deleted',
    entityType: 'comment',
    entityId: row.id,
    payload: { taskId: row.taskId },
  });
}
