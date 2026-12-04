// The error registry's one domain change: the status of an error group (open, resolved, ignored).
// Recording errors is not a command (apps/api/src/errors/record-error.ts): it writes no event, so
// a burst of errors never floods the permanent `events` table. A status change does, because
// "who closed this, and when" is history worth keeping.
import { assertCanSee, errorGroups } from '@rr/db';
import { AppError, errorGroupStatuses, idInput } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from './bus.js';

export type ErrorGroupRow = typeof errorGroups.$inferSelect;

/**
 * Sets a group's status. Input: `{ id, status }`. Admins of its company, and the system (which
 * reopens a resolved error that happens again); everyone else gets `not_found` (404), as for a
 * group that does not exist. The same status as now changes nothing and emits nothing; otherwise
 * emits `error_group.updated`.
 */
export const updateErrorGroupStatus = defineCommand({
  name: 'error_groups.update_status',
  input: z.strictObject({ id: idInput, status: z.enum(errorGroupStatuses) }),
  async run(tx, ctx, input, io): Promise<ErrorGroupRow> {
    await assertCanSee('error_group', tx, ctx.actor, input.id);
    const [group] = await tx
      .select()
      .from(errorGroups)
      .where(eq(errorGroups.id, input.id))
      .for('update');
    if (!group) throw new AppError('not_found', 404);
    if (group.status === input.status) return group;

    await tx
      .update(errorGroups)
      .set({ status: input.status, updatedAt: ctx.now })
      .where(eq(errorGroups.id, group.id));
    io.emit({
      type: 'error_group.updated',
      entityType: 'error_group',
      entityId: group.id,
      payload: { before: { status: group.status }, after: { status: input.status } },
    });
    return { ...group, status: input.status, updatedAt: ctx.now };
  },
});
