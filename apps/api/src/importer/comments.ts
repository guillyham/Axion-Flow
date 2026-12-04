// Imports what people wrote on a task in Runrun.it (GET /tasks/:id/comments; spec §10, §21).
//
// Only people's comments: Runrun.it's system messages ("X pausou o trabalho") are left out (our
// task log tells those from our own events), and so are guests' comments, since every comment
// here has an author among our users. A comment by somebody who left Runrun.it keeps its author,
// who comes in as a former person (`former-people.ts`) named by `commenter_name`. A comment keeps
// its Runrun.it time. Replies in a Runrun.it thread become plain comments, in time order. Their
// reactions and files are not imported (the files' details stay in the response cache).
import { taskComments, type Tx } from '@rr/db';
import { COMMENT_BODY_MAX, newId } from '@rr/shared';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import { htmlToText } from './html-text.js';
import {
  addImportedId,
  importedMultilineText,
  externalIdsOf,
  importedIds,
  noCounts,
  skip,
  SOURCE,
  toDate,
  type ImportCounts,
} from './imported-rows.js';
import { ourPeople } from './former-people.js';

const ENTITY_TYPE = 'comment';

/**
 * One comment as GET /tasks/:id/comments returns it (only the fields we use). A person's comment
 * has `user_id` (the same as its `author_id`, `author_type` `User`); a guest's has `guest_id`.
 */
export const runrunitComment = z.object({
  id: z.number().int().positive(),
  user_id: z.string().nullable().optional(),
  commenter_name: z.string().nullable().optional(),
  is_system_message: z.boolean().nullable().optional(),
  text: z.string().nullable().optional(),
  created_at: z.string(),
  edited_at: z.string().nullable().optional(),
});

export type RunrunitComment = z.output<typeof runrunitComment>;

type CommentRow = typeof taskComments.$inferSelect;

async function lockComments(tx: Tx, ids: string[]): Promise<Map<string, CommentRow>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select()
    .from(taskComments)
    .where(inArray(taskComments.id, ids))
    .for('update');
  return new Map(rows.map((row) => [row.id, row]));
}

const isoOf = (date: Date | null) => (date ? date.toISOString() : null);

/** The comment as clean plain text, cut to fit; empty when there is nothing to keep. */
const bodyOf = (comment: RunrunitComment) =>
  importedMultilineText(htmlToText(comment.text ?? ''), COMMENT_BODY_MAX);

async function createImportedComment(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  comment: RunrunitComment,
  fields: { taskId: string; authorId: string; body: string },
): Promise<void> {
  const commentId = newId();
  const createdAt = toDate(comment.created_at) ?? ctx.now;
  const editedAt = toDate(comment.edited_at);
  await tx.insert(taskComments).values({
    id: commentId,
    companyId: ctx.actor.companyId,
    ...fields,
    mentions: [],
    copyOfCommentId: null,
    createdAt,
    editedAt,
  });
  await addImportedId(tx, ctx, ENTITY_TYPE, String(comment.id), commentId);
  io.emit({
    type: 'comment.imported',
    entityType: ENTITY_TYPE,
    entityId: commentId,
    payload: {
      source: SOURCE,
      externalId: String(comment.id),
      taskId: fields.taskId,
      before: null,
      after: { ...fields, createdAt: createdAt.toISOString(), editedAt: isoOf(editedAt) },
    },
  });
}

/** Brings an imported comment up to date with an edit made in Runrun.it. */
async function updateImportedComment(
  tx: Tx,
  io: CommandIO,
  row: CommentRow,
  comment: RunrunitComment,
  body: string,
): Promise<boolean> {
  const current = { body: row.body, editedAt: isoOf(row.editedAt) };
  const incoming = { body, editedAt: isoOf(toDate(comment.edited_at)) };
  const before: Partial<typeof current> = {};
  const after: Partial<typeof current> = {};
  if (current.body !== incoming.body) {
    before.body = current.body;
    after.body = incoming.body;
  }
  if (current.editedAt !== incoming.editedAt) {
    before.editedAt = current.editedAt;
    after.editedAt = incoming.editedAt;
  }
  if (Object.keys(after).length === 0) return false;
  await tx
    .update(taskComments)
    .set({
      ...(after.body !== undefined && { body: after.body }),
      ...(after.editedAt !== undefined && { editedAt: toDate(after.editedAt) }),
    })
    .where(eq(taskComments.id, row.id));
  io.emit({
    type: 'comment.imported',
    entityType: ENTITY_TYPE,
    entityId: row.id,
    payload: { source: SOURCE, externalId: String(comment.id), taskId: row.taskId, before, after },
  });
  return true;
}

/**
 * Creates or updates the comments of one imported task. Input: `{ taskId, records }`, `taskId`
 * being the Runrun.it task id and `records` its GET /tasks/:id/comments answers. Emits
 * `comment.imported` per created or changed comment. System messages are not counted at all.
 */
export const importCommentsCommand = defineCommand({
  name: 'comments.import',
  input: z.strictObject({ taskId: z.number().int().positive(), records: z.array(runrunitComment) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const companyId = ctx.actor.companyId;
    const externalTaskId = String(input.taskId);
    const taskId = (await importedIds(tx, companyId, 'task', [externalTaskId])).get(externalTaskId);
    if (!taskId) {
      skip(counts, `task ${input.taskId}: not imported, so neither are its comments`);
      return counts;
    }
    const comments = input.records
      .filter((comment) => comment.is_system_message !== true)
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
    const ourIds = await importedIds(tx, companyId, ENTITY_TYPE, externalIdsOf(comments));
    const rows = await lockComments(tx, [...ourIds.values()]);
    // Only the authors of comments that will be imported, so nobody comes in for an empty one.
    const authorsNamed = comments.flatMap((comment) => {
      if (!comment.user_id || bodyOf(comment) === '') return [];
      return [{ runrunitId: comment.user_id, name: comment.commenter_name }];
    });
    const authors = await ourPeople(tx, ctx, io, counts, authorsNamed);

    for (const comment of comments) {
      const body = bodyOf(comment);
      const authorId = comment.user_id ? authors.get(comment.user_id) : undefined;
      if (!authorId || body === '') {
        const why = body === '' ? 'empty' : 'author (guest) not imported';
        skip(counts, `comment ${comment.id} on task ${input.taskId}: ${why}`);
        continue;
      }
      const row = rows.get(ourIds.get(String(comment.id)) ?? '');
      if (!row) {
        await createImportedComment(tx, ctx, io, comment, { taskId, authorId, body });
        counts.created += 1;
      } else if (await updateImportedComment(tx, io, row, comment, body)) {
        counts.updated += 1;
      } else {
        counts.unchanged += 1;
      }
    }
    return counts;
  },
});
