// What Quadros offers whom. The server decides every change (`assertCan` in the API, spec §23);
// these mirror it only so nobody is shown a button whose every click is refused.
import type {
  BoardListItemResponse,
  BoardMemberResponse,
  TeamResponse,
  UserResponse,
} from '@rr/shared';
import type { Me } from '../api.js';

/** "Novo quadro": the profile's "Criar quadros" switch (`POST /boards` checks `boards.create`). */
export function canCreateBoards(me: Pick<Me, 'profile'>): boolean {
  return me.profile.permissions.includes('boards.create');
}

/** What the card's ⋯ menu says about Apagar: allowed, or why not. */
export type BoardDeletion = 'allowed' | 'has_tasks';

/** Only an empty board can be deleted; the server refuses the others with 409. */
export function boardDeletion(board: Pick<BoardListItemResponse, 'hasTasks'>): BoardDeletion {
  return board.hasTasks === false ? 'allowed' : 'has_tasks';
}

/**
 * Datas do sprint: either day may be left empty, but a sprint cannot end before it starts (the
 * server refuses it with 400). Days as `<input type="date">` gives them, `YYYY-MM-DD` or ''.
 */
export function sprintDatesInOrder(startsOn: string, endsOn: string): boolean {
  return startsOn === '' || endsOn === '' || endsOn >= startsOn;
}

/** Active people, by name, without those already listed in `exceptIds`. */
export function peopleToOffer(
  users: readonly UserResponse[],
  exceptIds: readonly string[],
): UserResponse[] {
  const skipped = new Set(exceptIds);
  return users
    .filter((user) => user.isActive && !skipped.has(user.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** A board keeps at least one admin (spec §23): its last admin cannot be taken off. */
export function isLastAdmin(
  members: readonly BoardMemberResponse[],
  member: BoardMemberResponse,
): boolean {
  return member.isAdmin && members.filter((other) => other.isAdmin).length === 1;
}

/** One team in the board's team ticks (Acesso › Equipes, Novo quadro). */
export type TeamChoice = { team: TeamResponse; isTicked: boolean; canToggle: boolean };

/**
 * The teams to tick, by name: the active ones, and an archived one only while it is still ticked,
 * so it can be unticked. A locked team takes no new board (422 `team_locked`), so unticked it
 * cannot be ticked.
 */
export function teamChoices(
  teams: readonly TeamResponse[],
  tickedIds: readonly string[],
): TeamChoice[] {
  const ticked = new Set(tickedIds);
  return teams
    .filter((team) => !team.isArchived || ticked.has(team.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map((team) => {
      const isTicked = ticked.has(team.id);
      return { team, isTicked, canToggle: isTicked || !team.isLocked };
    });
}
