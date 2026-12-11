// What the ⋯ menu of a board's card on Quadros does: lock or unlock it, rename it and
// set its sprint dates (Configurações › Geral; the sprint charts cover those days), take people
// off it (Configurações › Acesso; its teams are in board-teams.ts), and delete it while it holds no tasks (Apagar).
//
// Who (spec §23, `lockBoardFor`): locking, the name and the sprint dates need `boards.edit_settings`,
// taking people off `boards.manage_members`, deleting `boards.archive`, each at a reach that covers
// the board: "os que administra" only where the actor is one of its admins, "todos" on any board
// they see. Being the board's admin gives none of them by itself. A board the actor cannot see is
// a 404, one it sees but may not change a 403 naming the permission (and the reach, when the line
// is on but stops short of this board).
//
// Deleting (spec §28): a board is history people report on, so only an empty one goes. Its
// columns, members, teams, favourites and chain rules belong to it and go with it (`ON DELETE CASCADE`);
// `board.deleted` keeps them by name, and every earlier event of the board stays in `events`.
import {
  boardMembers,
  boards,
  boardStages,
  boardTeams,
  tasks,
  teams,
  users,
  type Tx,
} from '@rr/db';
import { AppError, idInput, updateBoardBody, type EventPayload } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { lockBoardFor, type BoardMember, type BoardRow } from './boards.js';
import { defineCommand } from './bus.js';
import { changedFields } from './changes.js';
import { assertSprintDates } from './sprint-dates.js';

type BoardSnapshot = EventPayload<'board.deleted'>['snapshot'];

/**
 * Renames a board, locks or unlocks it, or sets its sprint dates. Input: `{ id, changes: { name?,
 * isLocked?, isSprint?, sprintStartsOn?, sprintEndsOn? } }`; a field left out stays as it is. Emits `board.updated` with
 * only what changed; nothing when nothing did. Its teams change in board-teams.ts.
 */
export const updateBoard = defineCommand({
  name: 'boards.update',
  input: z.strictObject({ id: idInput, changes: updateBoardBody }),
  async run(tx, ctx, input, io) {
    const board = await lockBoardFor(tx, ctx.actor, input.id, 'boards.edit_settings');
    const { name, isLocked, isSprint, sprintStartsOn, sprintEndsOn } = input.changes;
    const nextStartsOn = sprintStartsOn === undefined ? board.sprintStartsOn : sprintStartsOn;
    const nextEndsOn = sprintEndsOn === undefined ? board.sprintEndsOn : sprintEndsOn;
    assertSprintDates(isSprint ?? board.isSprint, nextStartsOn, nextEndsOn);

    const { before, after, changed } = changedFields(board, {
      name,
      isLocked,
      isSprint,
      sprintStartsOn,
      sprintEndsOn,
    });
    if (!changed) return board;

    await tx
      .update(boards)
      .set({ ...after, updatedAt: ctx.now })
      .where(eq(boards.id, board.id));
    io.emit({
      type: 'board.updated',
      entityType: 'board',
      entityId: board.id,
      payload: { before, after },
    });
    return { ...board, ...after, updatedAt: ctx.now } satisfies BoardRow;
  },
});

/**
 * Takes somebody off a board. Input: `{ boardId, userId }`. Somebody not on it → `not_found`;
 * its last admin → `conflict` (a board always keeps an admin, spec §23). They may still see the
 * board through one of its teams. Emits `board.member_removed`.
 */
export const removeBoardMember = defineCommand({
  name: 'boards.removeMember',
  input: z.strictObject({ boardId: idInput, userId: idInput }),
  async run(tx, ctx, input, io) {
    const board = await lockBoardFor(tx, ctx.actor, input.boardId, 'boards.manage_members');
    const members = await tx
      .select({ userId: boardMembers.userId, isAdmin: boardMembers.isAdmin })
      .from(boardMembers)
      .where(eq(boardMembers.boardId, board.id))
      .for('update');
    const member = members.find(
      (candidate) => candidate.userId.toUpperCase() === input.userId.toUpperCase(),
    );
    if (!member) throw new AppError('not_found', 404);
    const adminCount = members.filter((candidate) => candidate.isAdmin).length;
    if (member.isAdmin && adminCount === 1) {
      throw new AppError('conflict', 409, undefined, 'A board keeps at least one admin');
    }

    await tx
      .delete(boardMembers)
      .where(and(eq(boardMembers.boardId, board.id), eq(boardMembers.userId, member.userId)));
    io.emit({
      type: 'board.member_removed',
      entityType: 'board',
      entityId: board.id,
      payload: { before: member },
    });
    return member satisfies BoardMember;
  },
});

/** What `board.deleted` keeps of the rows that go with the board, read before they go. */
async function snapshotOf(tx: Tx, board: BoardRow): Promise<BoardSnapshot> {
  const boardTeamRows = await tx
    .select({ name: teams.name })
    .from(boardTeams)
    .innerJoin(teams, eq(teams.id, boardTeams.teamId))
    .where(eq(boardTeams.boardId, board.id))
    .orderBy(asc(teams.name));
  const stages = await tx
    .select({ name: boardStages.name })
    .from(boardStages)
    .where(eq(boardStages.boardId, board.id))
    .orderBy(asc(boardStages.position));
  const members = await tx
    .select({ userId: users.id, name: users.name, isAdmin: boardMembers.isAdmin })
    .from(boardMembers)
    .innerJoin(users, eq(users.id, boardMembers.userId))
    .where(eq(boardMembers.boardId, board.id))
    .orderBy(asc(boardMembers.createdAt), asc(boardMembers.userId));
  return {
    teamNames: boardTeamRows.map((team) => team.name),
    stages: stages.map((stage) => stage.name),
    members,
  };
}

/**
 * Deletes a board that holds no tasks. Input: `{ id }`. A board with any task (delivered, or out
 * of the actor's sight, too) → `conflict`: move or delete them first. Emits `board.deleted`.
 */
export const deleteBoard = defineCommand({
  name: 'boards.delete',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    const board = await lockBoardFor(tx, ctx.actor, input.id, 'boards.archive');

    // A task on its way in shares the board row we hold for update, so this answer is final.
    const [task] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.boardId, board.id))
      .limit(1);
    if (task) {
      throw new AppError(
        'conflict',
        409,
        undefined,
        'This board still has tasks: move or delete them first',
      );
    }

    const snapshot = await snapshotOf(tx, board);
    await tx.delete(boards).where(eq(boards.id, board.id));
    io.emit({
      type: 'board.deleted',
      entityType: 'board',
      entityId: board.id,
      payload: {
        before: { name: board.name, isLocked: board.isLocked },
        snapshot,
      },
    });
  },
});
