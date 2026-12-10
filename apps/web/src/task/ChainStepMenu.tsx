// A Tarefas encadeadas step's ⋯ menu (owner, 2026-12-10: "a per task option, set a stage ongoing
// and remove/add stage", in the one-menu-per-step layout the owner picked): Contínua, Mover para
// cima, Mover para baixo and Remover etapa, for this task only. The row itself stays as it was
// (person, hours). The task a board rule creates first has only Contínua: it cannot move or go.
import { useTranslation } from 'react-i18next';
import { Check, More } from '../components/icons.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from '../components/PopoverMenu.js';
import type { StepEdit } from './chainStepEdits.js';

export function ChainStepMenu({
  typeName,
  isOngoing,
  canMoveUp,
  canMoveDown,
  canRemove,
  disabled,
  onEdit,
}: {
  typeName: string;
  isOngoing: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** False for the task a rule creates first: only Contínua is offered. */
  canRemove: boolean;
  /** While a change is being saved. */
  disabled: boolean;
  onEdit: (edit: StepEdit) => void;
}) {
  const { t } = useTranslation();
  const menu = useFixedMenu();
  const label = t('chain.stepOptions', { type: typeName });

  return (
    <div className="chain__step-menu" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        ref={menu.button}
        className="chain__step-menu-button"
        aria-label={label}
        title={t('chain.stepOptionsTitle')}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menu.menuId : undefined}
        disabled={disabled}
        onClick={menu.toggle}
      >
        <More />
      </button>
      {menu.open && (
        <div
          className="menu chain__step-menu-list"
          role="menu"
          id={menu.menuId}
          aria-label={label}
          ref={menu.list}
          style={menu.placement}
          onKeyDown={moveFocusWithArrows}
        >
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={isOngoing}
            className="menu__item chain__ongoing-item"
            autoFocus
            onClick={() => menu.choose(() => onEdit({ kind: 'ongoing', isOngoing: !isOngoing }))}
          >
            <span className="chain__ongoing-check" aria-hidden="true">
              {isOngoing && <Check />}
            </span>
            <span>
              {t('chain.ongoing')}
              <span className="menu__hint">{t('chain.ongoingHint')}</span>
            </span>
          </button>
          {canRemove && (
            <>
              <div className="menu__separator" role="separator" />
              <MenuItem
                disabled={!canMoveUp}
                onSelect={() => menu.choose(() => onEdit({ kind: 'move', by: -1 }))}
              >
                {t('chain.moveUp')}
              </MenuItem>
              <MenuItem
                disabled={!canMoveDown}
                onSelect={() => menu.choose(() => onEdit({ kind: 'move', by: 1 }))}
              >
                {t('chain.moveDown')}
              </MenuItem>
              <div className="menu__separator" role="separator" />
              <MenuItem danger onSelect={() => menu.choose(() => onEdit({ kind: 'remove' }))}>
                {t('chain.remove')}
              </MenuItem>
            </>
          )}
        </div>
      )}
    </div>
  );
}
