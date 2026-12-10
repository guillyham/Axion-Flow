// A board card's ⋯ on Quadros, with what the person may do on that board (boardMenu.ts): Bloquear
// (or Desbloquear), Configurações (the board's one settings modal: Geral, Automações; owner choice
// B3, 2026-12-03) and, at the bottom, Apagar, disabled with its reason while the board holds tasks
// ("Mova ou apague as tarefas antes"). Each entry opens its dialog or saves at once (Bloquear).
import type { BoardListItemResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { More } from '../components/icons.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from '../components/PopoverMenu.js';
import { boardDeletion } from './boardListRules.js';
import type { BoardMenuEntries } from './boardMenu.js';

export function BoardCardMenu({
  board,
  entries,
  onToggleLock,
  onSettings,
  onDelete,
}: {
  board: BoardListItemResponse;
  entries: BoardMenuEntries;
  onToggleLock: () => void;
  onSettings: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const menu = useFixedMenu();
  const label = t('boardList.options', { name: board.name });
  const canDelete = boardDeletion(board) === 'allowed';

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
          {/* Focus starts on the first entry shown, an Apagar that cannot be used included. */}
          {entries.lock && (
            <MenuItem autoFocus onSelect={() => menu.choose(onToggleLock)}>
              {board.isLocked ? t('boardList.unlock') : t('boardList.lock')}
            </MenuItem>
          )}
          {entries.settings && (
            <MenuItem autoFocus={!entries.lock} onSelect={() => menu.choose(onSettings)}>
              {t('boardList.settingsMenu')}
            </MenuItem>
          )}
          {entries.delete && (
            <>
              {entries.settings && <div className="menu__separator" role="separator" />}
              <MenuItem
                danger
                autoFocus={!entries.settings}
                unavailable={!canDelete}
                onSelect={() => menu.choose(onDelete)}
              >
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
