// The selection bar at the top of the board (spec §27): "N tarefas selecionadas", × to clear the
// selection, and the bulk actions as icon buttons with tooltips. Alocados and Datas open a small
// menu of their three actions. Only what the person may do to some task shows
// (`isBulkActionOffered`). Each action opens its dialog (BulkActionDialog) through `onAction`.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ASSIGNEE_ACTIONS,
  DATE_ACTIONS,
  isBulkActionOffered,
  type BulkActionId,
} from '../board/bulkActions.js';
import { useMay } from '../permissions/can.js';
import {
  CalendarLarge,
  Close,
  Deliver,
  FolderLarge,
  Grid,
  MoveStage,
  People,
  Square,
  Trash,
} from './icons.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from './PopoverMenu.js';

type OnAction = (action: BulkActionId) => void;

function BarButton({
  label,
  danger = false,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={
        danger ? 'selection-bar__action selection-bar__action--danger' : 'selection-bar__action'
      }
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** "Alocados ›" and "Datas ›": an icon button that opens the group's actions. */
function BarGroup({
  label,
  actions,
  onAction,
  children,
}: {
  label: string;
  actions: readonly BulkActionId[];
  onAction: OnAction;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const menu = useFixedMenu();
  if (actions.length === 0) return null;
  return (
    <div className="card-menu" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        ref={menu.button}
        className="selection-bar__action"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menu.menuId : undefined}
        onClick={menu.toggle}
      >
        {children}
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
          {actions.map((action, index) => (
            <MenuItem
              key={action}
              autoFocus={index === 0}
              onSelect={() => menu.choose(() => onAction(action))}
            >
              {t(`bulk.${action}.label`)}
            </MenuItem>
          ))}
        </div>
      )}
    </div>
  );
}

export function SelectionBar({
  count,
  onClear,
  onAction,
}: {
  count: number;
  onClear: () => void;
  onAction: OnAction;
}) {
  const { t } = useTranslation();
  const label = t('selection.count', { count });
  const may = useMay();
  const isOffered = (action: BulkActionId) => isBulkActionOffered(action, may);
  const button = (action: BulkActionId, icon: ReactNode) =>
    isOffered(action) && (
      <BarButton
        label={t(`bulk.${action}.label`)}
        danger={action === 'delete'}
        onClick={() => onAction(action)}
      >
        {icon}
      </BarButton>
    );

  return (
    <div className="selection-bar" role="toolbar" aria-label={label}>
      <BarButton label={t('selection.clear')} onClick={onClear}>
        <Close />
      </BarButton>
      <span className="selection-bar__count">{label}</span>
      {isOffered('deliver') && <span className="selection-bar__divider" aria-hidden="true" />}
      {button('deliver', <Deliver />)}
      {button('move', <MoveStage />)}
      <BarGroup
        label={t('bulk.assignees')}
        actions={ASSIGNEE_ACTIONS.filter(isOffered)}
        onAction={onAction}
      >
        <People />
      </BarGroup>
      <BarGroup
        label={t('bulk.dates')}
        actions={DATE_ACTIONS.filter(isOffered)}
        onAction={onAction}
      >
        <CalendarLarge />
      </BarGroup>
      {button('setProject', <FolderLarge />)}
      {/* The grid and the square: read as type and urgent, to confirm (spec §27). */}
      {button('setType', <Grid />)}
      {button('setUrgent', <Square />)}
      {isOffered('delete') && <span className="selection-bar__divider" aria-hidden="true" />}
      {button('delete', <Trash />)}
    </div>
  );
}
