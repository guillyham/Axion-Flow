// One board on Quadros: its name (cut with "…" when long, the whole name in the tooltip), a lock
// when it is locked, and the ⋯ menu for those who may do something on it. The name opens the board.
import type { BoardListItemResponse } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { BoardIcon, Lock } from '../components/icons.js';
import { BoardCardMenu } from './BoardCardMenu.js';
import { boardMenuEntries } from './boardMenu.js';
import { isBoardLocked } from '../components/boardAvailability.js';

export function BoardCard({
  board,
  onToggleLock,
  onSettings,
  onDelete,
}: {
  board: BoardListItemResponse;
  onToggleLock: () => void;
  onSettings: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const locked = isBoardLocked(board);
  const menuEntries = boardMenuEntries(board);

  return (
    <li className="board-card" data-locked={locked} data-sprint={board.isSprint}>
      <Link
        to="/boards/$boardId"
        params={{ boardId: board.id }}
        className="board-card__link"
        title={board.name}
      >
        <BoardIcon />
        <span className="board-card__name">{board.name}</span>
      </Link>
      {locked && (
        <span
          className="board-card__lock"
          role="img"
          aria-label={t('boardList.locked')}
          title={t('boardList.lockedHint')}
        >
          <Lock />
        </span>
      )}
      {menuEntries && (
        <BoardCardMenu
          board={board}
          entries={menuEntries}
          onToggleLock={onToggleLock}
          onSettings={onSettings}
          onDelete={onDelete}
        />
      )}
    </li>
  );
}
