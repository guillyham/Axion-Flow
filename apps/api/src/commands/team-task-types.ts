// Replace a team's recommendation specialities under the same lock/permission as editing it.
import { assertCanSee, teamTaskTypes, taskTypes } from '@rr/db';
import { teamTaskTypesBody, idInput, AppError } from '@rr/shared';
import { eq, inArray, and } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { assertCan } from './permissions.js';
import { lockVisibleTeam } from './teams.js';
export const setTeamTaskTypes = defineCommand({
  name: 'teams.setTaskTypes',
  input: teamTaskTypesBody.extend({ id: idInput }),
  async run(tx, ctx, input, io) {
    await assertCanSee('team', tx, ctx.actor, input.id);
    await assertCan(tx, ctx.actor, 'lists.teams');
    const team = await lockVisibleTeam(tx, ctx.actor, input.id);
    const wanted = [...new Set(input.taskTypeIds.map((id) => id.toUpperCase()))].sort();
    const found = wanted.length
      ? await tx
          .select({ id: taskTypes.id })
          .from(taskTypes)
          .where(and(eq(taskTypes.companyId, ctx.actor.companyId), inArray(taskTypes.id, wanted)))
      : [];
    if (found.length !== wanted.length) throw new AppError('not_found', 404);
    const before = (
      await tx
        .select({ id: teamTaskTypes.taskTypeId })
        .from(teamTaskTypes)
        .where(eq(teamTaskTypes.teamId, team.id))
    )
      .map((row) => row.id)
      .sort();
    const after = found.map((row) => row.id).sort();
    if (JSON.stringify(before) === JSON.stringify(after)) return { taskTypeIds: after };
    await tx.delete(teamTaskTypes).where(eq(teamTaskTypes.teamId, team.id));
    if (after.length)
      await tx
        .insert(teamTaskTypes)
        .values(
          after.map((taskTypeId) => ({ teamId: team.id, taskTypeId, companyId: team.companyId })),
        );
    io.emit({
      type: 'team.task_types_set',
      entityType: 'team',
      entityId: team.id,
      payload: { before: { taskTypeIds: before }, after: { taskTypeIds: after } },
    });
    return { taskTypeIds: after };
  },
});
