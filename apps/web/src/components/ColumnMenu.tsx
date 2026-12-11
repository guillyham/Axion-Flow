// The column's options (⋯, spec §27): "Nova tarefa nesta coluna" (the prototype's header has no +,
// so creating on a stage starts here), "Selecionar todas as tarefas da coluna", "Organizar coluna"
// (OrganizeColumnDialog.tsx: put its tasks in a chosen order), then every bulk action the person
// may take on some task (`isBulkActionOffered`), applied to all the column's cards. Each action
// opens its dialog, which names the count before anything changes ("Vale para N tarefas."). For
// people who may edit the board's stages (`ColumnEditing`), it also has "Editar coluna"
// (EditColumnDialog.tsx: name and type; only the name for the Backlog), moves the column left or
// right (the keyboard's way to reorder; the pointer drags the header; never the Backlog, which
// stays first) and, at the bottom, "Apagar coluna": disabled with its reason while the column holds
// tasks or is the board's last done or last open column (columnOrder.ts). An open done column shows
// only those column entries.
import { useTranslation } from 'react-i18next';
import { BULK_ACTIONS, isBulkActionOffered, type BulkActionId } from '../board/bulkActions.js';
import type { ColumnDeletion, SideDirection } from '../board/columnOrder.js';
import { useCanEverywhere, useMay } from '../permissions/can.js';
import { More } from './icons.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from './PopoverMenu.js';

/** Opens the dialog of `action` for `numbers`. */
export type ColumnBulkAction = (action: BulkActionId, numbers: readonly number[]) => void;

/** What someone who may edit the board's stages can do to this column from its menu. */
export type ColumnEditing = {
  /** False for the Backlog, which stays first: its menu has no moves. */
  isMovable: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  /** Resolves once the server has answered. */
  onMove: (direction: SideDirection) => Promise<void>;
  deletion: ColumnDeletion;
  onDelete: () => void;
};

/** "Editar coluna", for people who may edit the board's stages; the Backlog included. */
export type ColumnSettings = { onEdit: () => void };

export function ColumnMenu({
  stageName,
  numbers,
  onNewTask,
  onSelectAll,
  onBulkAction,
  onOrganize,
  editing,
  settings,
  showTaskActions = true,
}: {
  stageName: string;
  /** The column's cards, top to bottom. */
  numbers: readonly number[];
  onNewTask: () => void;
  onSelectAll: () => void;
  onBulkAction: ColumnBulkAction;
  /** Opens "Organizar coluna" (OrganizeColumnDialog.tsx). */
  onOrganize: () => void;
  /** Absent for people who may not edit stages. */
  editing?: ColumnEditing;
  /** Absent for people who may not edit stages. */
  settings?: ColumnSettings;
  /** False for an open done column: only moving and removing the column itself. */
  showTaskActions?: boolean;
}) {
  // The server refuses these without the switch (spec §23); the menu says so up front.
  const may = useMay();
  const mayOrganize = useCanEverywhere('tasks.edit');
  const bulkActions = BULK_ACTIONS.filter((action) => isBulkActionOffered(action, may));
  const { t } = useTranslation();
  const menu = useFixedMenu();
  const label = t('column.options', { stage: stageName });
  const isEmpty = numbers.length === 0;
  // Reordering the columns can take the focus away with the moved node; give it back, so the
  // next move is one Enter away.
  const move = (direction: SideDirection) =>
    menu.choose(() => {
      void editing?.onMove(direction).then(() => menu.button.current?.focus());
    });

  return (
    <div className="card-menu" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        ref={menu.button}
        className="column__button"
        aria-label={label}
        title={t('column.optionsTitle')}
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
          {showTaskActions && (
            <MenuItem
              autoFocus
              disabled={!may('tasks.create')}
              onSelect={() => menu.choose(onNewTask)}
            >
              {t('column.newTaskHere')}
            </MenuItem>
          )}
          {settings && (
            <>
              {showTaskActions && <div className="menu__separator" role="separator" />}
              <MenuItem autoFocus={!showTaskActions} onSelect={() => menu.choose(settings.onEdit)}>
                {t('column.edit')}
              </MenuItem>
            </>
          )}
          {editing?.isMovable && (
            <>
              {showTaskActions && !settings && <div className="menu__separator" role="separator" />}
              <MenuItem
                autoFocus={!showTaskActions && !settings && editing.canMoveLeft}
                disabled={!editing.canMoveLeft}
                onSelect={() => move('left')}
              >
                {t('column.moveLeft')}
              </MenuItem>
              <MenuItem
                autoFocus={
                  !showTaskActions && !settings && !editing.canMoveLeft && editing.canMoveRight
                }
                disabled={!editing.canMoveRight}
                onSelect={() => move('right')}
              >
                {t('column.moveRight')}
              </MenuItem>
            </>
          )}
          {showTaskActions && (
            <>
              <div className="menu__separator" role="separator" />
              <MenuItem disabled={isEmpty} onSelect={() => menu.choose(onSelectAll)}>
                {t('column.selectAll')}
              </MenuItem>
              {/* Organizar sets the order of everybody's cards, so it asks Editar tarefas at "todas". */}
              {mayOrganize && (
                <MenuItem disabled={isEmpty} onSelect={() => menu.choose(onOrganize)}>
                  {t('column.organize')}
                </MenuItem>
              )}
              {bulkActions.length > 0 && <div className="menu__separator" role="separator" />}
              {bulkActions.map((action) => (
                <MenuItem
                  key={action}
                  disabled={isEmpty}
                  danger={action === 'delete'}
                  onSelect={() => menu.choose(() => onBulkAction(action, numbers))}
                >
                  {t(`bulk.${action}.label`)}
                </MenuItem>
              ))}
            </>
          )}
          {editing && (
            <>
              <div className="menu__separator" role="separator" />
              <MenuItem
                danger
                disabled={editing.deletion !== 'allowed'}
                onSelect={() => menu.choose(editing.onDelete)}
              >
                {t('column.delete')}
                {editing.deletion === 'has_tasks' && (
                  <span className="menu__hint">{t('column.deleteBlocked')}</span>
                )}
                {editing.deletion === 'last_done' && (
                  <span className="menu__hint">{t('column.deleteLastDone')}</span>
                )}
                {editing.deletion === 'last_open' && (
                  <span className="menu__hint">{t('column.deleteLastOpen')}</span>
                )}
              </MenuItem>
            </>
          )}
        </div>
      )}
    </div>
  );
}
