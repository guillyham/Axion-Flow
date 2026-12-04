// Task types made and changed by hand in the Configurações panel: name, short name (spec §22,
// A8), colour, standard effort, kind of work (the sprint's Capacidade) and hidden. The importer brings the Runrun.it ones (importer/task-types.ts); a
// type is never deleted, because tasks keep it (spec §24), so "archive" is `isHidden`.
import { canSeeTaskTypes, taskTypes } from '@rr/db';
import { AppError, createTaskTypeBody, idInput, newId, updateTaskTypeBody } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';
import { changedFields } from './changes.js';
import { assertCan } from './permissions.js';

export type TaskTypeRow = typeof taskTypes.$inferSelect;

/**
 * Creates a type. Input: `{ name, shortName?, color?, standardEffortMinutes?, workKind? }`. Needs `lists.task_types` (`forbidden`
 * without it). It starts visible, not chainable, with a two-hour default effort. Emits
 * `task_type.created` with every field.
 */
export const createTaskType = defineCommand({
  name: 'taskTypes.create',
  input: createTaskTypeBody,
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    if (!(await canSeeTaskTypes(tx, actor))) throw new AppError('not_found', 404);
    await assertCan(tx, actor, 'lists.task_types');

    const fields = {
      name: input.name,
      shortName: input.shortName,
      color: input.color,
      isChainable: false,
      isHidden: false,
      standardEffortMinutes: input.standardEffortMinutes,
      isDefault: false,
      workKind: input.workKind,
    };
    const type: TaskTypeRow = {
      id: newId(),
      companyId: actor.companyId,
      ...fields,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(taskTypes).values(type);
    io.emit({
      type: 'task_type.created',
      entityType: 'task_type',
      entityId: type.id,
      payload: { after: fields },
    });
    return type;
  },
});

/**
 * Changes a type. Input: `{ id, changes: { name?, shortName?, color?, isHidden?, standardEffortMinutes?, workKind? } }`. Needs
 * `lists.task_types`; a type the actor cannot see → `not_found`. Emits `task_type.updated` with only
 * what changed; nothing changed emits nothing. Follow-ups created before keep their title, and
 * tasks keep a type that is hidden.
 */
export const updateTaskType = defineCommand({
  name: 'taskTypes.update',
  input: z.strictObject({ id: idInput, changes: updateTaskTypeBody }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    if (!(await canSeeTaskTypes(tx, actor))) throw new AppError('not_found', 404);
    await assertCan(tx, actor, 'lists.task_types');
    const [type] = await tx
      .select()
      .from(taskTypes)
      .where(and(eq(taskTypes.id, input.id), eq(taskTypes.companyId, actor.companyId)))
      .for('update');
    if (!type) throw new AppError('not_found', 404);

    const { before, after, changed } = changedFields(type, input.changes);
    if (!changed) return type;

    await tx
      .update(taskTypes)
      .set({ ...after, updatedAt: ctx.now })
      .where(eq(taskTypes.id, type.id));
    io.emit({
      type: 'task_type.updated',
      entityType: 'task_type',
      entityId: type.id,
      payload: { before, after },
    });
    return { ...type, ...after, updatedAt: ctx.now };
  },
});
