// The teams a board is open to (Quadros › ⋯ › Acesso › Equipes): ticking a team opens the board to
// everyone in it, unticking closes it again (visibility.ts reads `board_teams`). A board may be
// open to no team, one or several.
//
// Each tick is its own command and event (`board.team_added` / `board.team_removed`), like the
// people list beside it (`board.member_added` / `board.member_removed`). A whole-list
// `board.teams_set` would let two admins who tick different teams at the same moment undo each
// other's tick, since each would send the list it saw; one team per change cannot.
//
// Who: `boards.edit_settings` at a reach that covers the board (spec §23, `lockBoardFor`), as for
// locking it. A board or a team the actor cannot see is a 404.
import { boardTeams, type Db, type Tx } from '@rr/db';
import { AppError, idInput } from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { assertTeamOpen, lockVisibleTeam } from './board-lock.js';
import { lockBoardFor } from './boards.js';
import { defineCommand } from './bus.js';

export type BoardTeam = { boardId: string; teamId: string };

/**
 * The team ids of each board in `boardIds`, oldest first. A board open to no team maps to `[]`.
 */
export async function teamIdsOfBoards(
  db: Db | Tx,
  boardIds: readonly string[],
): Promise<Map<string, string[]>> {
  const teamIdsByBoard = new Map<string, string[]>(boardIds.map((id) => [id, []]));
  if (boardIds.length === 0) return teamIdsByBoard;
  const rows = await db
    .select({ boardId: boardTeams.boardId, teamId: boardTeams.teamId })
    .from(boardTeams)
    .where(inArray(boardTeams.boardId, [...boardIds]))
    .orderBy(asc(boardTeams.createdAt), asc(boardTeams.teamId));
  for (const row of rows) teamIdsByBoard.get(row.boardId)?.push(row.teamId);
  return teamIdsByBoard;
}

/** The team ids of one board, oldest first. */
export async function teamIdsOfBoard(db: Db | Tx, boardId: string): Promise<string[]> {
  return (await teamIdsOfBoards(db, [boardId])).get(boardId) ?? [];
}

/**
 * Opens a board to one more team. Input: `{ boardId, teamId }`. A team already on it → `conflict`;
 * a locked team takes no new board → `team_locked` (422). Emits `board.team_added`.
 */
export const addBoardTeam = defineCommand({
  name: 'boards.addTeam',
  input: z.strictObject({ boardId: idInput, teamId: idInput }),
  async run(tx, ctx, input, io): Promise<BoardTeam> {
    const board = await lockBoardFor(tx, ctx.actor, input.boardId, 'boards.edit_settings');
    const team = await lockVisibleTeam(tx, ctx.actor, input.teamId);
    if ((await teamIdsOfBoard(tx, board.id)).includes(team.id)) {
      throw new AppError('conflict', 409, undefined, 'The board is already open to this team');
    }
    assertTeamOpen(team);

    await tx.insert(boardTeams).values({
      boardId: board.id,
      teamId: team.id,
      companyId: board.companyId,
      createdAt: ctx.now,
    });
    io.emit({
      type: 'board.team_added',
      entityType: 'board',
      entityId: board.id,
      payload: { after: { teamId: team.id } },
    });
    return { boardId: board.id, teamId: team.id };
  },
});

/**
 * Closes a board to a team. Input: `{ boardId, teamId }`. A team the board is not open to →
 * `not_found`. Its people may still see the board through another team or its people list.
 * Emits `board.team_removed`.
 */
export const removeBoardTeam = defineCommand({
  name: 'boards.removeTeam',
  input: z.strictObject({ boardId: idInput, teamId: idInput }),
  async run(tx, ctx, input, io): Promise<void> {
    const board = await lockBoardFor(tx, ctx.actor, input.boardId, 'boards.edit_settings');
    const teamId = (await teamIdsOfBoard(tx, board.id)).find(
      (candidate) => candidate.toUpperCase() === input.teamId.toUpperCase(),
    );
    if (teamId === undefined) throw new AppError('not_found', 404);

    await tx
      .delete(boardTeams)
      .where(and(eq(boardTeams.boardId, board.id), eq(boardTeams.teamId, teamId)));
    io.emit({
      type: 'board.team_removed',
      entityType: 'board',
      entityId: board.id,
      payload: { before: { teamId } },
    });
  },
});
