// Tags (spec §20): people with `lists.tags` create, rename, recolour, archive and restore them in the
// Configurações panel; whoever may write a task sets its tags. A tag is never deleted (spec
// §24): archived, it leaves the pickers and stays on the tasks that carry it.
import { canSeeTags, isDuplicateEntryError, tags, taskTags, type Tx } from '@rr/db';
import {
  AppError,
  createTagBody,
  idInput,
  newId,
  setTaskTagsBody,
  updateTagBody,
  type Actor,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type Emit } from './bus.js';
import { changedFields } from './changes.js';
import { assertCan } from './permissions.js';
import { lockVisibleTask, numberInput } from './tasks.js';

export type TagRow = typeof tags.$inferSelect;

const NAME_TAKEN = 'A tag with this name already exists';

/** Runs a write that may hit the unique tag name, turning that into a `conflict`. */
async function withUniqueName(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (isDuplicateEntryError(error)) throw new AppError('conflict', 409, undefined, NAME_TAKEN);
    throw error;
  }
}

/** For whoever has `lists.tags` (`forbidden` for the others), after the 404 for those who see no tags. */
async function assertCanManageTags(tx: Tx, actor: Actor): Promise<void> {
  if (!(await canSeeTags(tx, actor))) throw new AppError('not_found', 404);
  await assertCan(tx, actor, 'lists.tags');
}

/**
 * Creates a tag. Input: `{ name, color? }`. A name the company already has, ignoring accents
 * and capitals (the table collation) → `conflict`. Emits `tag.created`.
 */
export const createTag = defineCommand({
  name: 'tags.create',
  input: createTagBody,
  async run(tx, ctx, input, io) {
    await assertCanManageTags(tx, ctx.actor);
    return insertNewTag(tx, ctx, input, io.emit);
  },
});

/** The task picker needs permission to edit its task, independently of tag administration. */
export const createTaskTag = defineCommand({
  name: 'tasks.createTag',
  input: createTagBody.extend({ number: numberInput }),
  async run(tx, ctx, input, io) {
    await lockVisibleTask(tx, ctx.actor, input.number);
    return insertNewTag(tx, ctx, input, io.emit);
  },
});

async function insertNewTag(
  tx: Tx,
  ctx: CommandContext,
  input: z.infer<typeof createTagBody>,
  emit: Emit,
): Promise<TagRow> {
  const fields = { name: input.name, color: input.color, isArchived: false };
  const tag: TagRow = {
    id: newId(),
    companyId: ctx.actor.companyId,
    ...fields,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  await withUniqueName(() => tx.insert(tags).values(tag));
  emit({
    type: 'tag.created',
    entityType: 'tag',
    entityId: tag.id,
    payload: { after: fields },
  });
  return tag;
}

/**
 * Changes a tag. Input: `{ id, changes: { name?, color?, isArchived? } }`. A tag of another
 * company or none → `not_found`; a name another tag has → `conflict`. Emits `tag.updated` with
 * only what changed; nothing changed emits nothing.
 */
export const updateTag = defineCommand({
  name: 'tags.update',
  input: z.strictObject({ id: idInput, changes: updateTagBody }),
  async run(tx, ctx, input, io) {
    await assertCanManageTags(tx, ctx.actor);
    const [row] = await tx
      .select()
      .from(tags)
      .where(and(eq(tags.id, input.id), eq(tags.companyId, ctx.actor.companyId)))
      .for('update');
    if (!row) throw new AppError('not_found', 404);

    const { before, after, changed } = changedFields(row, input.changes);
    if (!changed) return row;

    await withUniqueName(() =>
      tx
        .update(tags)
        .set({ ...after, updatedAt: ctx.now })
        .where(eq(tags.id, row.id)),
    );
    io.emit({
      type: 'tag.updated',
      entityType: 'tag',
      entityId: row.id,
      payload: { before, after },
    });
    return { ...row, ...after, updatedAt: ctx.now };
  },
});

/**
 * The company's tags with these ids, as the database spells them (ids compare without regard to
 * case there). One that is missing or of another company → `not_found`.
 */
async function tagsOfCompany(tx: Tx, actor: Actor, tagIds: string[]): Promise<TagRow[]> {
  if (tagIds.length === 0) return [];
  const rows = await tx
    .select()
    .from(tags)
    .where(and(eq(tags.companyId, actor.companyId), inArray(tags.id, tagIds)));
  if (rows.length !== tagIds.length) throw new AppError('not_found', 404);
  return rows;
}

/**
 * Replaces a task's tags. Input: `{ number, tagIds }`. For whoever may write the task (a hidden
 * task → `not_found`, a guest → `forbidden`). An archived tag the task already carries may stay;
 * putting one on anew → `invalid_tag`. Emits `task.tags_set` with every tag id before and
 * after, sorted; the same tags again emit nothing. Answers the task row.
 */
export const setTaskTags = defineCommand({
  name: 'tasks.setTags',
  input: setTaskTagsBody.extend({ number: numberInput }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const task = await lockVisibleTask(tx, actor, input.number);
    const wanted = await tagsOfCompany(tx, actor, input.tagIds);

    const current = await tx
      .select({ tagId: taskTags.tagId })
      .from(taskTags)
      .where(eq(taskTags.taskId, task.id));
    const before = current.map((link) => link.tagId).sort();
    const after = wanted.map((tag) => tag.id).sort();
    if (before.join() === after.join()) return task;

    const added = wanted.filter((tag) => !before.includes(tag.id));
    const archived = added.find((tag) => tag.isArchived);
    if (archived) throw new AppError('invalid_tag', 422, { tagId: archived.id });

    const removed = before.filter((tagId) => !after.includes(tagId));
    if (removed.length > 0) {
      await tx
        .delete(taskTags)
        .where(and(eq(taskTags.taskId, task.id), inArray(taskTags.tagId, removed)));
    }
    if (added.length > 0) {
      await tx
        .insert(taskTags)
        .values(added.map((tag) => ({ taskId: task.id, tagId: tag.id, createdAt: ctx.now })));
    }
    io.emit({
      type: 'task.tags_set',
      entityType: 'task',
      entityId: task.id,
      payload: { before, after },
    });
    return task;
  },
});
