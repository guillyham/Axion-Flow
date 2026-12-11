// A Tarefas encadeadas step's ⋯ menu (owner, 2026-12-10: "a per task option, set a stage ongoing
// and remove/add stage", in the one-menu-per-step layout the owner picked): Contínua, Mover para
// cima, Mover para baixo and Remover etapa, for this task only. The row itself stays as it was
// (person, hours). The task a board rule creates first has only Contínua: it cannot move or go.
// As the prototype's menus (task.dc.html): below its button, one line per item, the label on the
// left and what it means, muted, on the right (owner report 2026-12-10: opening over the rows,
// with Contínua on two indented lines, it did not look right).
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
  mustKeepPerson = false,
  disabled,
  onEdit,
}: {
  typeName: string;
  isOngoing: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** False for the task a rule creates first: only Contínua is offered. */
  canRemove: boolean;
  /** The step is planned for somebody the viewer may not take off: it moves, and stays. */
  mustKeepPerson?: boolean;
  /** While a change is being saved. */
  disabled: boolean;
  onEdit: (edit: StepEdit) => void;
}) {
  const { t } = useTranslation();
  const menu = useFixedMenu({ alignment: 'end', belowOnly: true });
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
            title={t('chain.ongoingHint')}
            autoFocus
            onClick={() => menu.choose(() => onEdit({ kind: 'ongoing', isOngoing: !isOngoing }))}
          >
            {t('chain.ongoing')}
            <span className="chain__ongoing-mark" aria-hidden="true">
              {isOngoing ? <Check /> : t('chain.noHours')}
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
              <MenuItem
                danger
                disabled={mustKeepPerson}
                onSelect={() => menu.choose(() => onEdit({ kind: 'remove' }))}
              >
                {t('chain.remove')}
                {mustKeepPerson && (
                  <span className="menu__hint">{t('chain.removeKeepsPerson')}</span>
                )}
              </MenuItem>
            </>
          )}
        </div>
      )}
    </div>
  );
}
