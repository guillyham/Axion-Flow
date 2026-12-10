// Quadros shows unlocked boards by default; "Mostrar bloqueados" includes locked work for access
// and administration. Cards use the board switcher's
// order: names A→Z, the newest sprint first among boards of one name (boardOrder.ts). "Novo quadro" for
// those who may create boards; on each card, a ⋯ menu to lock it, open its Configurações (name,
// sprint, who sees it, automations) and delete it while it is empty, each for whoever may do it on
// that board (board-list/boardMenu.ts). Each of those opens a modal over this screen.
import type { BoardListItemResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingStatus, PlaceholderListRows } from '../components/LoadingPlaceholder.js';
import { api } from '../api.js';
import { BoardCard } from '../board-list/BoardCard.js';
import { canCreateBoards } from '../board-list/boardListRules.js';
import { DeleteBoardDialog } from '../board-list/DeleteBoardDialog.js';
import { NewBoardDialog } from '../board-list/NewBoardDialog.js';
import { useOpenBoardSettings } from '../board-settings/BoardSettingsDialog.js';
import { AppShell } from '../components/AppShell.js';
import { newestNumberFirst } from '../components/boardOrder.js';
import { boardsForNavigation } from '../components/boardAvailability.js';
import { Plus } from '../components/icons.js';
import { boardsQuery, keys, meQuery } from '../queries.js';
import { Toggle } from '../components/Toggle.js';

/** The modal open over the list, if any. */
type OpenDialog = { kind: 'new' } | { kind: 'delete'; board: BoardListItemResponse } | null;

export function BoardsScreen() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const boards = useQuery(boardsQuery);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [showLocked, setShowLocked] = useState(false);
  const listedBoards = showLocked ? (boards.data ?? []) : boardsForNavigation(boards.data ?? []);
  const emptyMessage = boards.data?.length ? t('boardList.noUnlocked') : t('boards.empty');
  const toggleLock = useToggleLock();
  const openSettings = useOpenBoardSettings();
  const close = () => setDialog(null);

  return (
    <AppShell me={me}>
      <main className="page page--padded">
        <div className="page-heading">
          <h1 className="page-title">{t('boards.title')}</h1>
          <Toggle className="boards-show-locked" checked={showLocked} onChange={setShowLocked}>
            {t('boardList.showLocked')}
          </Toggle>
          {canCreateBoards(me) && (
            <button type="button" className="button" onClick={() => setDialog({ kind: 'new' })}>
              <Plus />
              {t('boardList.new.open')}
            </button>
          )}
        </div>
        {/* Placeholder cards where the boards will be, while they come. */}
        {boards.isPending && (
          <>
            <LoadingStatus />
            <ul className="board-list" aria-label={t('boards.title')} aria-busy="true">
              <PlaceholderListRows rows={6} rowClassName="board-card" />
            </ul>
          </>
        )}
        {(boards.isError || toggleLock.isError) && (
          <p className="error-text" role="alert">
            {toggleLock.isError
              ? t('boardList.lockFailed', { message: toggleLock.error.message })
              : t('app.error')}
          </p>
        )}
        {boards.data && listedBoards.length === 0 && <p className="notice">{emptyMessage}</p>}
        {boards.data && listedBoards.length > 0 && (
          <ul className="board-list" aria-label={t('boards.title')}>
            {newestNumberFirst(listedBoards).map((board) => (
              <BoardCard
                key={board.id}
                board={board}
                onToggleLock={() => toggleLock.mutate(board)}
                onSettings={() => openSettings(board.id, 'general')}
                onDelete={() => setDialog({ kind: 'delete', board })}
              />
            ))}
          </ul>
        )}
      </main>
      {dialog?.kind === 'new' && <NewBoardDialog myId={me.id} onClose={close} />}
      {dialog?.kind === 'delete' && <DeleteBoardDialog board={dialog.board} onClose={close} />}
    </AppShell>
  );
}

/** Bloquear / Desbloquear: saved at once, then the cards and the board itself are read again. */
function useToggleLock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (board: BoardListItemResponse) =>
      api.updateBoard(board.id, { isLocked: !board.isLocked }),
    onSuccess: async (board) => {
      await queryClient.invalidateQueries({ queryKey: keys.boards });
      void queryClient.invalidateQueries({ queryKey: keys.board(board.id), exact: true });
    },
  });
}
