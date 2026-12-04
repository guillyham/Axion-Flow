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
import { SelectBox } from '../components/SelectBox.js';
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

// Sort and status are immediate list controls, with no advanced filter sidebar.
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
  return (
    <>
      <label className="error-list__filter">
        {t('settings.errors.sortLabel')}
        <SelectBox
          aria-label={t('settings.errors.sortLabel')}
          value={sort}
          onChange={(event) => onSort(event.target.value as Sort)}
        >
          <option value="recent">{t('settings.errors.sort.recent')}</option>
          <option value="frequent">{t('settings.errors.sort.frequent')}</option>
        </SelectBox>
      </label>
      <label className="error-list__filter">
        {t('settings.errors.statusLabel')}
        <SelectBox
          aria-label={t('settings.errors.statusLabel')}
          value={status ?? 'all'}
          onChange={(event) => {
            const value = event.target.value;
            onStatus(value === 'all' ? null : (value as ErrorGroupStatus));
          }}
        >
          <option value="all">{t('settings.errors.statusFilter.all')}</option>
          {errorGroupStatuses.map((value) => (
            <option key={value} value={value}>
              {t(`settings.errors.statusFilter.${value}`)}
            </option>
          ))}
        </SelectBox>
      </label>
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
          <SelectBox
            aria-label={t('settings.errors.statusOf', { message: group.message })}
            value={group.status}
            disabled={save.isPending}
            onChange={(event) => save.mutate(event.target.value as ErrorGroupStatus)}
          >
            {errorGroupStatuses.map((value) => (
              <option key={value} value={value}>
                {t(`settings.errors.status.${value}`)}
              </option>
            ))}
          </SelectBox>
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
