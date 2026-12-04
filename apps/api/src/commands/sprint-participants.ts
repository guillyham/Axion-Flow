// A sprint's explicit participants, and whether each counts in the sprint's capacity, without
// granting or revoking any board access.
import { activePeopleWhoSeeBoard, sprintParticipants } from '@rr/db';
import {
  AppError,
  idInput,
  sprintParticipantCapacityBody,
  sprintParticipantsBody,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { defineCommand } from './bus.js';
import { lockBoardFor } from './boards.js';

/**
 * Replaces the participant list. People who stay keep their row, so "Conta na capacidade do
 * sprint" survives saving the list again.
 */
export const setSprintParticipants = defineCommand({
  name: 'boards.setSprintParticipants',
  input: sprintParticipantsBody.extend({ id: idInput }),
  async run(tx, ctx, input, io) {
    const board = await lockBoardFor(tx, ctx.actor, input.id, 'boards.edit_settings');
    const wanted = [...new Set(input.userIds.map((id) => id.toUpperCase()))].sort();
    const eligible = new Set(await activePeopleWhoSeeBoard(tx, board.companyId, board.id));
    if (wanted.some((id) => !eligible.has(id))) throw new AppError('not_found', 404);
    const before = (
      await tx
        .select({ id: sprintParticipants.userId })
        .from(sprintParticipants)
        .where(eq(sprintParticipants.boardId, board.id))
    )
      .map((row) => row.id)
      .sort();
    if (JSON.stringify(before) === JSON.stringify(wanted)) return { userIds: wanted };
    const removed = before.filter((id) => !wanted.includes(id));
    const added = wanted.filter((id) => !before.includes(id));
    if (removed.length)
      await tx
        .delete(sprintParticipants)
        .where(
          and(
            eq(sprintParticipants.boardId, board.id),
            inArray(sprintParticipants.userId, removed),
          ),
        );
    if (added.length)
      await tx.insert(sprintParticipants).values(
        added.map((userId) => ({
          boardId: board.id,
          userId,
          companyId: board.companyId,
          createdAt: ctx.now,
        })),
      );
    io.emit({
      type: 'board.sprint_participants_set',
      entityType: 'board',
      entityId: board.id,
      payload: { before: { userIds: before }, after: { userIds: wanted } },
    });
    return { userIds: wanted };
  },
});

/**
 * "Conta na capacidade do sprint" for one participant (owner, 2026-12-04). Off, the person stays
 * in the sprint, in its list and its assignments, but apps/api/src/capacity/capacity-groups.ts puts
 * them apart: their hours leave the sprint's capacity and their work is summed apart. Same right
 * as choosing the participants; someone who is not one is a 404.
 */
export const setSprintParticipantCapacity = defineCommand({
  name: 'boards.setSprintParticipantCapacity',
  input: sprintParticipantCapacityBody.extend({ id: idInput, userId: idInput }),
  async run(tx, ctx, input, io) {
    const board = await lockBoardFor(tx, ctx.actor, input.id, 'boards.edit_settings');
    const userId = input.userId.toUpperCase();
    const isParticipant = and(
      eq(sprintParticipants.boardId, board.id),
      eq(sprintParticipants.userId, userId),
    );
    const [participant] = await tx
      .select({ isCountedInCapacity: sprintParticipants.isCountedInCapacity })
      .from(sprintParticipants)
      .where(isParticipant);
    if (!participant) throw new AppError('not_found', 404);
    const result = { userId, isCountedInCapacity: input.isCountedInCapacity };
    if (participant.isCountedInCapacity === input.isCountedInCapacity) return result;
    await tx
      .update(sprintParticipants)
      .set({ isCountedInCapacity: input.isCountedInCapacity })
      .where(isParticipant);
    io.emit({
      type: 'board.sprint_participant_capacity_set',
      entityType: 'board',
      entityId: board.id,
      payload: {
        userId,
        before: { isCountedInCapacity: participant.isCountedInCapacity },
        after: { isCountedInCapacity: input.isCountedInCapacity },
      },
    });
    return result;
  },
});
