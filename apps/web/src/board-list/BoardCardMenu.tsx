// A board card's ⋯ on Quadros, for the board's admins: Bloquear (or Desbloquear), Configurações
// (the board's one settings modal: Geral, Acesso, Automações; owner choice B3, 2026-12-03) and, at
// the bottom, Apagar, disabled with its reason while the board holds tasks ("Mova ou apague as
// tarefas antes"). Each entry opens its dialog or saves at once (Bloquear).
import type { BoardListItemResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { More } from '../components/icons.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from '../components/PopoverMenu.js';
import { useCan } from '../permissions/can.js';
import { boardDeletion } from './boardListRules.js';

export function BoardCardMenu({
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
  const menu = useFixedMenu();
  const label = t('boardList.options', { name: board.name });
  const canDelete = boardDeletion(board) === 'allowed';
  const mayDeleteBoards = useCan('boards.archive');

  return (
    <div className="card-menu" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        ref={menu.button}
        className="board-card__menu-button"
        aria-label={label}
        title={t('boardList.optionsTitle')}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menu.menuId : undefined}
        onClick={menu.toggle}
      >
        <More />
      </button>
      {menu.open && (
        <div
          className="menu card-menu__list"
          role="menu"
          id={menu.menuId}
          aria-label={label}
          ref={menu.list}
          style={menu.placement}
          onKeyDown={moveFocusWithArrows}
        >
          <MenuItem autoFocus onSelect={() => menu.choose(onToggleLock)}>
            {board.isLocked ? t('boardList.unlock') : t('boardList.lock')}
          </MenuItem>
          <MenuItem onSelect={() => menu.choose(onSettings)}>
            {t('boardList.settingsMenu')}
          </MenuItem>
          {/* Deleting needs the profile's "Arquivar quadros" (boards.archive): being the board's
              admin is not enough (spec §23). */}
          {mayDeleteBoards && (
            <>
              <div className="menu__separator" role="separator" />
              <MenuItem danger disabled={!canDelete} onSelect={() => menu.choose(onDelete)}>
                {t('boardList.delete')}
                {!canDelete && <span className="menu__hint">{t('boardList.deleteHasTasks')}</span>}
              </MenuItem>
            </>
          )}
        </div>
      )}
    </div>
  );
}
