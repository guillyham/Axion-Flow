// Configurações › Erros: the error registry, for admins only (settings/permissions.ts; the server
// answers 404 to everyone else). Every error people ran into, grouped (identical errors are one
// row), newest or most frequent first, with a status an admin changes: Aberto, Resolvido,
// Ignorado. A row opens to show each time it happened, with its stack (ErrorGroupDetails.tsx).
// The errors are recorded by themselves (apps/web/src/errors/, apps/api/src/errors/). Exportar
// downloads the errors the filters show, whole, for the developers (errors/export.ts). Limpar
// marks every open error resolved (ClearErrors.tsx).
import type { ErrorGroupResponse, ErrorGroupStatus } from '@rr/shared';
import { errorGroupStatuses } from '@rr/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import {
  downloadTextFile,
  errorExportFileName,
  errorExportJson,
  errorExportMarkdown,
  type ErrorExportFormat,
} from '../errors/export.js';
import { formatSeenAt } from '../errors/format.js';
import { errorGroupsQuery, keys } from '../queries.js';
import { ClearErrorsButton } from './ClearErrors.js';
import { ErrorGroupDetails } from './ErrorGroupDetails.js';
import { SectionHeader } from './SectionHeader.js';
import { TabState } from './TabState.js';
import { useListSave } from './useListSave.js';

type Sort = 'recent' | 'frequent';

const REFRESH = [{ queryKey: keys.errorGroups }];

export function ErrorsTab() {
  const { t } = useTranslation();
  const [sort, setSort] = useState<Sort>('recent');
  const [status, setStatus] = useState<ErrorGroupStatus | null>('open');
  const groups = useQuery(errorGroupsQuery(sort, status));

  return (
    <div className="settings-list">
      <SectionHeader
        title={t('settings.tabs.errors')}
        help={t('settings.errors.hint')}
        action={
          <div className="error-list__actions">
            <ClearErrorsButton />
            <ExportButtons sort={sort} status={status} />
          </div>
        }
      />
      <div className="settings-list__toolbar">
        <ErrorListControls sort={sort} status={status} onSort={setSort} onStatus={setStatus} />
        {groups.data && (
          <span className="settings-list__count" role="status">
            {t('settings.errors.shown', { count: groups.data.length })}
          </span>
        )}
      </div>
      <ErrorGroupList groups={groups.data} error={groups.error} />
    </div>
  );
}

// Sort and status are immediate list controls, with no advanced filter sidebar. Their captions
// are spans in a div, not a <label> around the field: that label would click the field again when
// an option of its list is clicked, opening the list once more.
function ErrorListControls({
  sort,
  status,
  onSort,
  onStatus,
}: {
  sort: Sort;
  status: ErrorGroupStatus | null;
  onSort: (value: Sort) => void;
  onStatus: (value: ErrorGroupStatus | null) => void;
}) {
  const { t } = useTranslation();
  const sortChoices: SelectChoice[] = [
    { value: 'recent', label: t('settings.errors.sort.recent') },
    { value: 'frequent', label: t('settings.errors.sort.frequent') },
  ];
  const statusChoices: SelectChoice[] = [
    { value: 'all', label: t('settings.errors.statusFilter.all') },
    ...errorGroupStatuses.map((value) => ({
      value,
      label: t(`settings.errors.statusFilter.${value}`),
    })),
  ];
  return (
    <>
      <div className="error-list__filter">
        <span>{t('settings.errors.sortLabel')}</span>
        <SelectField
          label={t('settings.errors.sortLabel')}
          value={sort}
          choices={sortChoices}
          onChange={(value) => onSort(value as Sort)}
        />
      </div>
      <div className="error-list__filter">
        <span>{t('settings.errors.statusLabel')}</span>
        <SelectField
          label={t('settings.errors.statusLabel')}
          value={status ?? 'all'}
          choices={statusChoices}
          onChange={(value) => onStatus(value === 'all' ? null : (value as ErrorGroupStatus))}
        />
      </div>
    </>
  );
}

/** Downloads what the filters show, asked afresh so the file has every occurrence and stack. */
function ExportButtons({ sort, status }: { sort: Sort; status: ErrorGroupStatus | null }) {
  const { t } = useTranslation();
  const exportFile = useMutation({
    mutationFn: async (format: ErrorExportFormat) => {
      const exported = await api.exportErrorGroups(sort, status);
      const fileName = errorExportFileName(new Date(), format);
      if (format === 'json') {
        downloadTextFile(fileName, errorExportJson(exported, t), 'application/json');
      } else {
        downloadTextFile(fileName, errorExportMarkdown(exported, t), 'text/markdown');
      }
    },
  });

  return (
    <div className="error-list__export">
      <button
        type="button"
        className="button"
        title={t('settings.errors.export.jsonHint')}
        disabled={exportFile.isPending}
        onClick={() => exportFile.mutate('json')}
      >
        {t('settings.errors.export.json')}
      </button>
      <button
        type="button"
        className="button button--outline"
        title={t('settings.errors.export.markdownHint')}
        disabled={exportFile.isPending}
        onClick={() => exportFile.mutate('md')}
      >
        {t('settings.errors.export.markdown')}
      </button>
      {exportFile.error && (
        <p className="settings-form__error" role="alert">
          {t('settings.errors.export.failed', { message: exportFile.error.message })}
        </p>
      )}
    </div>
  );
}

function ErrorGroupList({
  groups,
  error,
}: {
  groups: ErrorGroupResponse[] | undefined;
  error: Error | null;
}) {
  const { t } = useTranslation();
  if (!groups) return <TabState error={error} />;
  if (groups.length === 0) {
    return <p className="settings-list__empty">{t('settings.errors.empty')}</p>;
  }
  return (
    <ul className="settings-list__rows" aria-label={t('settings.errors.listLabel')}>
      {groups.map((group) => (
        <ErrorGroupRow key={group.id} group={group} />
      ))}
    </ul>
  );
}

function ErrorGroupRow({ group }: { group: ErrorGroupResponse }) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  const save = useListSave(
    (status: ErrorGroupStatus) => api.updateErrorGroup(group.id, status),
    REFRESH,
  );
  const statusChoices: SelectChoice[] = errorGroupStatuses.map((value) => ({
    value,
    label: t(`settings.errors.status.${value}`),
  }));

  return (
    <li className="settings-row error-row" data-status={group.status}>
      <div className="settings-row__view">
        <button
          type="button"
          className="error-row__toggle"
          aria-expanded={isOpen}
          onClick={() => setOpen((open) => !open)}
        >
          <span className="error-row__message">{group.message}</span>
          <span className="error-row__details">
            {t(`settings.errors.kind.${group.kind}`)} · {group.route} ·{' '}
            {t('settings.errors.times', { count: group.occurrenceCount })} ·{' '}
            {t('settings.errors.people', { count: group.userCount })} ·{' '}
            {t('settings.errors.lastSeen', { when: formatSeenAt(group.lastSeenAt) })}
          </span>
        </button>
        <div className="settings-row__actions">
          <SelectField
            label={t('settings.errors.statusOf', { message: group.message })}
            value={group.status}
            choices={statusChoices}
            disabled={save.isPending}
            onChange={(value) => save.mutate(value as ErrorGroupStatus)}
          />
        </div>
      </div>
      {save.error && (
        <p className="settings-form__error" role="alert">
          {t('settings.saveFailed', { message: save.error.message })}
        </p>
      )}
      {isOpen && <ErrorGroupDetails groupId={group.id} />}
    </li>
  );
}
