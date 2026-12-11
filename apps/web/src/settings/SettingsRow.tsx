// One item of a Configurações list: its colour, name and details, "Arquivado" when it is, and
// the icons Editar and Arquivar (or Restaurar) from RowActions.tsx. Editar swaps the row for the
// tab's own editor. Archiving (spec §24) hides the item from pickers and keeps it on its tasks. A row may also open a panel of
// its own under it (a team's people), and a tab may add its own chips and buttons (a team's
// Bloqueada, Bloquear and Apagar).
import type { QueryFilters } from '@tanstack/react-query';
import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ColorDot } from './ColorField.js';
import { ArchiveAction, EditAction } from './RowActions.js';
import { saveErrorText, useListSave } from './useListSave.js';

export type RowPanel = {
  /** What the button shows, like "Pessoas (3)". */
  buttonText: string;
  /** Its accessible name, which says whose panel it is: "Pessoas de Produto". */
  buttonLabel: string;
  render: () => ReactNode;
};

/**
 * How a row of a list people put in order is dragged to another place (dnd-kit's `useSortable`).
 */
export type RowDrag = {
  rowRef: (row: HTMLElement | null) => void;
  /** Where the drag puts the row for now. */
  style: CSSProperties;
  isDragging: boolean;
  /** The grip that picks the row up, first in it. */
  handle: ReactNode;
};

export function SettingsRow({
  name,
  color,
  details,
  isArchived,
  setArchived,
  refresh,
  renderEditor,
  panel,
  chips,
  actions,
  drag,
}: {
  name: string;
  /** Types and tags have a colour (null: none); projects and clients have none (undefined). */
  color?: string | null;
  details?: ReactNode;
  isArchived: boolean;
  setArchived: (isArchived: boolean) => Promise<unknown>;
  refresh: readonly QueryFilters[];
  /** The inline editor; it calls `close` once saved or cancelled. */
  renderEditor: (close: () => void) => ReactNode;
  /** A button that shows and hides more of the item under its row, like a team's people. */
  panel?: RowPanel;
  /** More chips after "Arquivado", like a team's "Bloqueada". */
  chips?: ReactNode;
  /** More buttons after Arquivar, like a team's Bloquear and Apagar. */
  actions?: ReactNode;
  /** Only in a list with an order of its own, like Motivos de justificativa. */
  drag?: RowDrag;
}) {
  const { t } = useTranslation();
  const [isEditing, setIsEditing] = useState(false);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const panelId = useId();
  const archive = useListSave(setArchived, refresh);

  if (isEditing) {
    return <li className="settings-row">{renderEditor(() => setIsEditing(false))}</li>;
  }

  return (
    <li
      ref={drag?.rowRef}
      className={drag?.isDragging ? 'settings-row settings-row--dragging' : 'settings-row'}
      style={drag?.style}
      data-archived={isArchived || undefined}
    >
      <div className="settings-row__view">
        {drag?.handle}
        {color !== undefined && <ColorDot color={color} />}
        <span className="settings-row__name" title={name}>
          {name}
        </span>
        {details !== undefined && <span className="settings-row__details">{details}</span>}
        {isArchived && <span className="settings-row__archived">{t('settings.archived')}</span>}
        {chips}
        <span className="settings-row__actions">
          {panel && (
            <button
              type="button"
              className="button button--outline settings-row__button"
              aria-label={panel.buttonLabel}
              aria-expanded={isPanelOpen}
              aria-controls={panelId}
              onClick={() => setIsPanelOpen(!isPanelOpen)}
            >
              {panel.buttonText}
            </button>
          )}
          <EditAction name={name} onClick={() => setIsEditing(true)} />
          <ArchiveAction
            name={name}
            isArchived={isArchived}
            wording="archive"
            isSaving={archive.isPending}
            onToggle={() => archive.mutate(!isArchived)}
          />
          {actions}
        </span>
      </div>
      {panel && isPanelOpen && (
        <div className="settings-row__panel" id={panelId}>
          {panel.render()}
        </div>
      )}
      {archive.isError && (
        <p className="error-text settings-form__error" role="alert">
          {saveErrorText(t, archive.error)}
        </p>
      )}
    </li>
  );
}
