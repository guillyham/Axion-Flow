// A task type's name, default time, kind of work and actions aligned under the Tipos column headers.
import type { TaskTypeResponse } from '@rr/shared';
import type { QueryFilters } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { followupTag } from '../components/ruleChain.js';
import { formatEstimateInput } from '../task/estimate.js';
import { ColorDot } from './ColorField.js';
import { ArchiveAction, EditAction } from './RowActions.js';
import { saveErrorText, useListSave } from './useListSave.js';

export function TypeRow({
  type,
  refresh,
  renderEditor,
}: {
  type: TaskTypeResponse;
  refresh: readonly QueryFilters[];
  renderEditor: (close: () => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const [isEditing, setIsEditing] = useState(false);
  const archive = useListSave(
    (isHidden: boolean) => api.updateTaskType(type.id, { isHidden }),
    refresh,
  );
  if (isEditing)
    return (
      <tr className="settings-table__editing">
        <td colSpan={4}>{renderEditor(() => setIsEditing(false))}</td>
      </tr>
    );
  return (
    <>
      <tr className="settings-table__row" data-archived={type.isHidden || undefined}>
        <td>
          <div className="type-row__name">
            <ColorDot color={type.color} />
            <span className="settings-row__name">{type.name}</span>
            <span className="settings-row__details">
              [
              {followupTag({
                typeName: type.name,
                shortName: type.shortName,
                workKind: type.workKind,
              })}
              ]
            </span>
            {type.isHidden && (
              <span className="settings-row__archived">{t('settings.archived')}</span>
            )}
          </div>
        </td>
        <td className="settings-table__number">
          {formatEstimateInput(type.standardEffortMinutes)}
        </td>
        <td className="settings-table__muted">
          {type.workKind
            ? t(`capacity.balanceKind.${type.workKind}`)
            : t('settings.types.noWorkKind')}
        </td>
        <td className="settings-table__actions">
          <EditAction name={type.name} onClick={() => setIsEditing(true)} />
          <ArchiveAction
            name={type.name}
            isArchived={type.isHidden}
            wording="archive"
            isSaving={archive.isPending}
            onToggle={() => archive.mutate(!type.isHidden)}
          />
        </td>
      </tr>
      {archive.isError && (
        <tr>
          <td colSpan={4}>
            <p className="error-text settings-form__error" role="alert">
              {saveErrorText(t, archive.error)}
            </p>
          </td>
        </tr>
      )}
    </>
  );
}
