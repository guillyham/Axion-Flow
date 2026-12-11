// A locked board (Quadros › ⋯ › Bloquear), or any board of a locked team (Configurações › Equipes
// › Bloquear), accepts nothing new: no task is created, cloned, made
// as a follow-up or moved into it, and no column is added. The tasks already on it can still be
// edited, moved between its columns and delivered, so locking never strands work in progress.
// Reopening finished work requires an open destination board; tasks.move checks that exception.
//
// Every command that brings something new onto a board reads the board row, and its teams' rows,
// with a lock (shared or for update) and then asks here. `boards.update` and `teams.update` lock
// their row for update to change `is_locked`, so the two wait for each other and a lock never
// lets one more task slip in.
import { assertCanSee, boards, boardTeams, teams, type Tx } from '@rr/db';
import { AppError, type Actor } from '@rr/shared';
import { and, eq } from 'drizzle-orm';

export type BoardLockState = { isLocked: boolean; teamIsLocked: boolean };

/**
 * Whether the board is locked, and whether any team it is open to is: locking a team freezes
 * every board it sees, also one shared with other teams. Reads the board row and all its teams'
 * rows with a shared lock. Call it after the board row itself is locked (lock order: board, then
 * team).
 */
export async function lockStateOf(tx: Tx, boardId: string): Promise<BoardLockState> {
  const [board] = await tx
    .select({ isLocked: boards.isLocked })
    .from(boards)
    .where(eq(boards.id, boardId))
    .for('share');
  const boardTeamRows = await tx
    .select({ isLocked: teams.isLocked })
    .from(boardTeams)
    .innerJoin(teams, eq(teams.id, boardTeams.teamId))
    .where(eq(boardTeams.boardId, boardId))
    .for('share');
  return {
    isLocked: board?.isLocked ?? false,
    teamIsLocked: boardTeamRows.some((team) => team.isLocked),
  };
}

/**
 * Keeps the board's chain rules as they are until this transaction ends: a save locks the board for
 * update (`boards.setChainRules`), so it comes wholly before or wholly after. For every command that
 * acts on the rules it reads; take it before the task (lock order: board, then task).
 */
export async function holdChainRules(tx: Tx, boardId: string): Promise<void> {
  await tx.select({ id: boards.id }).from(boards).where(eq(boards.id, boardId)).for('share');
}

/**
 * A team of the actor's company it can see, read with a shared lock so it cannot be locked
 * meanwhile (lock order: board, then team). Hidden or another company's → `not_found`.
 */
export async function lockVisibleTeam(
  tx: Tx,
  actor: Actor,
  teamId: string,
): Promise<{ id: string; isLocked: boolean }> {
  await assertCanSee('team', tx, actor, teamId);
  const [team] = await tx
    .select({ id: teams.id, isLocked: teams.isLocked })
    .from(teams)
    .where(and(eq(teams.id, teamId), eq(teams.companyId, actor.companyId)))
    .for('share');
  if (!team) throw new AppError('not_found', 404);
  return team;
}

/** Throws `board_locked` (422) when the board is locked, `team_locked` when one of its teams is. */
export function assertBoardOpen(state: BoardLockState): void {
  if (state.isLocked) throw new AppError('board_locked', 422);
  if (state.teamIsLocked) throw new AppError('team_locked', 422);
}

/** Throws `team_locked` (422) when the team a new board would join is locked. */
export function assertTeamOpen(team: { isLocked: boolean }): void {
  if (team.isLocked) throw new AppError('team_locked', 422);
}
