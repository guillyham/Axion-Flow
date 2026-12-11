// A stale save asks the person to compare their draft with what is saved before choosing.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { keys, taskLogQuery } from '../queries.js';
import { RichTextEditor } from '../richText/RichTextEditor.js';
import type { TaskEditConflict as Conflict } from './taskConflicts.js';
import { conflictingEditFields, editFields, sameEditValue } from './taskEditMerge.js';
import { DescriptionConflictChanges, TextConflictChanges } from './TaskConflictChanges.js';
import { useWhenText } from './useWhenText.js';

export function TaskEditConflict({
  conflict,
  onKeepMine,
  onUseSaved,
  disabled = false,
  taskNumber,
}: {
  conflict: Conflict;
  onKeepMine: () => void;
  onUseSaved: () => void;
  disabled?: boolean;
  taskNumber?: number;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const whenText = useWhenText('log');
  const log = useQuery({ ...taskLogQuery(taskNumber ?? 0), enabled: taskNumber !== undefined });
  const overlapping = conflictingEditFields(conflict.base, conflict.current, conflict.changes);
  const fields = overlapping.length ? overlapping : editFields(conflict.changes);
  const author = (field: string) =>
    log.data?.find((entry) => {
      if (field === 'assigneeIds')
        return entry.type === 'task.assigned' || entry.type === 'task.unassigned';
      const after = entry.data.after as Record<string, unknown> | undefined;
      return (
        entry.type === 'task.updated' &&
        after &&
        field in after &&
        sameEditValue(after[field], conflict.current[field])
      );
    });
  const nameOf = (key: readonly unknown[], id: unknown) =>
    (client.getQueryData<{ id: string; name: string }[]>(key) ?? []).find((item) => item.id === id)
      ?.name ?? t('taskScreen.conflict.unavailable');
  const value = (field: string, stored: unknown) => {
    if (stored == null || stored === '') return t('taskScreen.conflict.empty');
    if (field === 'description')
      return (
        <RichTextEditor
          label={t('taskScreen.description')}
          placeholder=""
          value={String(stored)}
          isEditable={false}
          canTickWhileReading={false}
          onChange={() => {}}
        />
      );
    if (field === 'projectId') return nameOf(keys.projects, stored);
    if (field === 'typeId') return nameOf(keys.taskTypes, stored);
    if (field === 'assigneeIds' && Array.isArray(stored))
      return (
        stored.map((id) => nameOf(keys.users, id)).join(', ') || t('taskScreen.conflict.empty')
      );
    if (typeof stored === 'boolean')
      return t(stored ? 'taskScreen.conflict.yes' : 'taskScreen.conflict.no');
    if (field === 'desiredStartAt' || field === 'desiredDueAt')
      return new Date(String(stored)).toLocaleString('pt-BR');
    return String(stored);
  };
  const changesFor = (field: string, stored: unknown) => {
    const before = conflict.base?.[field];
    if (before === undefined) return value(field, stored);
    if (field === 'description')
      return (
        <DescriptionConflictChanges before={String(before ?? '')} after={String(stored ?? '')} />
      );
    if (field === 'title')
      return <TextConflictChanges before={String(before ?? '')} after={String(stored ?? '')} />;
    if (sameEditValue(before, stored)) return <span>{t('taskScreen.conflict.unchanged')}</span>;
    return (
      <span className="task-conflict-diff">
        <del>{value(field, before)}</del>
        {' → '}
        <mark>{value(field, stored)}</mark>
      </span>
    );
  };
  return (
    // The person's own version, refused by the server, lives only here until they choose.
    <section className="task-edit-conflict" role="alert" data-unsaved>
      <h2>{t('taskScreen.conflict.title')}</h2>
      <p>{t('taskScreen.conflict.explanation')}</p>
      <p className="task-edit-conflict__legend">
        <del>{t('taskScreen.conflict.removed')}</del>
        {' · '}
        <mark>{t('taskScreen.conflict.added')}</mark>
      </p>
      <table>
        <thead>
          <tr>
            <th>{t('taskScreen.conflict.field')}</th>
            <th>{t('taskScreen.conflict.mine')}</th>
            <th>{t('taskScreen.conflict.saved')}</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((field) => {
            const draft = (conflict.changes as Record<string, unknown>)[field];
            const entry = author(field);
            return (
              <tr key={field}>
                <th>{t(`taskScreen.conflict.fields.${field}`)}</th>
                <td>
                  {draft === undefined
                    ? t('taskScreen.conflict.unchanged')
                    : changesFor(field, draft)}
                </td>
                <td>
                  <p className="task-edit-conflict__author">
                    {entry ? (
                      <>
                        <strong>{entry.actor?.name ?? t('taskLog.system')}</strong>
                        {' · '}
                        <time dateTime={entry.at}>{whenText(entry.at)}</time>
                      </>
                    ) : (
                      t('taskScreen.conflict.authorUnavailable')
                    )}
                  </p>
                  {changesFor(field, conflict.current[field])}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="task-edit-conflict__actions">
        <button
          className="button button--outline"
          type="button"
          onClick={onUseSaved}
          disabled={disabled}
        >
          {t('taskScreen.conflict.useSaved')}
        </button>
        <button className="button" type="button" onClick={onKeepMine} disabled={disabled}>
          {t('taskScreen.conflict.keepMine')}
        </button>
      </div>
    </section>
  );
}
