// Configurações do quadro › Geral › Acesso: who sees the board, and changing it. Visibility itself
// is decided on the server only (packages/db/src/visibility.ts): company admins see every board;
// the other people see the boards open to any of their teams and the boards they are on. So this
// section edits those two things, as chips (owner choice B3, 2026-12-03): the board's teams
// (Equipes) and its people (Pessoas no quadro). Each change is its own request and event, saved at
// once. A board keeps at least one admin, so its last admin's chip has no ×.
//
// Permission profiles (Perfis) say what people may do, not what they see (spec §11, §23), and are
// not served by the API yet (pending/perfis.ts), so they are not listed here.
import type { BoardDetailResponse, UserResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { isLastAdmin, peopleToOffer } from '../board-list/boardListRules.js';
import { TeamChips } from '../board-list/TeamChips.js';
import { ChipPicker, type Chip } from '../components/ChipPicker.js';
import { canOnBoard } from '../permissions/can.js';
import { keys, teamsQuery, usersQuery } from '../queries.js';

/** After any change: the board's own data and the list's cards. */
function useAccessChange<TInput>(boardId: string, change: (input: TInput) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.board(boardId), exact: true });
      void queryClient.invalidateQueries({ queryKey: keys.boards });
    },
  });
}

/** The chips only: GeneralPanel's Acesso section gives them their title and explanation. */
export function AccessPanel({ board }: { board: BoardDetailResponse }) {
  const users = useQuery(usersQuery);

  return (
    <div className="board-access">
      {/* The teams need the same switch as the name (board-teams.ts). */}
      {canOnBoard(board, 'boards.edit_settings') && <TeamAccess board={board} />}
      {canOnBoard(board, 'boards.manage_members') && (
        <PeopleAccess board={board} users={users.data ?? []} />
      )}
    </div>
  );
}

function TeamAccess({ board }: { board: BoardDetailResponse }) {
  const { t } = useTranslation();
  const teams = useQuery(teamsQuery);
  const add = useAccessChange(board.id, (teamId: string) => api.addBoardTeam(board.id, teamId));
  const remove = useAccessChange(board.id, (teamId: string) =>
    api.removeBoardTeam(board.id, teamId),
  );
  const failed = add.error ?? remove.error;

  return (
    <>
      <TeamChips
        teams={teams.data ?? []}
        chosenIds={board.teamIds}
        disabled={add.isPending || remove.isPending}
        onAdd={(teamId) => add.mutate(teamId)}
        onRemove={(teamId) => remove.mutate(teamId)}
      />
      {failed && (
        <p className="error-text" role="alert">
          {t('boardList.access.failed', { message: failed.message })}
        </p>
      )}
    </>
  );
}

function PeopleAccess({
  board,
  users,
}: {
  board: BoardDetailResponse;
  users: readonly UserResponse[];
}) {
  const { t } = useTranslation();
  const add = useAccessChange(board.id, (userId: string) => api.addBoardMember(board.id, userId));
  const remove = useAccessChange(board.id, (userId: string) =>
    api.removeBoardMember(board.id, userId),
  );
  const failed = add.error ?? remove.error;
  const namesById = new Map(users.map((user) => [user.id, user.name]));
  const chips: Chip[] = board.members.map((member) => ({
    id: member.userId,
    name: namesById.get(member.userId) ?? t('boardList.access.unknownPerson'),
    note: member.isAdmin ? t('boardList.access.admin') : undefined,
    canRemove: !isLastAdmin(board.members, member),
    keepReason: t('boardList.access.lastAdmin'),
  }));
  const options = peopleToOffer(
    users,
    board.members.map((member) => member.userId),
  ).map((person) => ({ id: person.id, name: person.name }));

  return (
    <>
      <ChipPicker
        label={t('boardList.access.people')}
        chips={chips}
        options={options}
        addLabel={t('boardList.access.addPerson')}
        addText={t('boardList.access.addPersonShort')}
        removeLabel={(chip) => t('boardList.access.removeOf', { name: chip.name })}
        disabled={add.isPending || remove.isPending}
        onAdd={(userId) => add.mutate(userId)}
        onRemove={(userId) => remove.mutate(userId)}
      />
      {failed && (
        <p className="error-text" role="alert">
          {t('boardList.access.failed', { message: failed.message })}
        </p>
      )}
    </>
  );
}
