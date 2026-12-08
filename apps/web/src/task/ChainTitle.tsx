// "Título" in Tarefas encadeadas, under "Vai para" and "Projeto" (owner request 2026-12-08): the
// title of the task a "Criar em outro quadro" rule creates from this one. The rule copies this
// task's title, but a specification titled "[ESPECIFICAR] Tratar RG…" should make a sprint task
// without the prefix, so the task may plan another title, per rule. It behaves like "Vai para"
// (ChainDestination.tsx) and "Projeto" (ChainProject.tsx): a field for whoever may edit the task,
// the same words as text for anyone else, and once the rule has created its task a record that no
// longer changes.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import type { PlanningGroup as Group } from './planningRows.js';

/**
 * "Título" for one rule: the record of the title planned, once the rule created its task; before
 * that, the field for whoever may edit the task, or the same words as text.
 */
export function ChainTitle({
  taskNumber,
  sourceTitle,
  group,
  canEdit,
}: {
  taskNumber: number;
  /** This task's own title: the rule's task takes it unless another is planned. */
  sourceTitle: string;
  group: Group;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  if (group.createdTask !== null) {
    // A task created with this task's own title shows it in "Foi para" already.
    if (group.chosenTitle === null) return null;
    return (
      <p className="planning__goes planning__went">
        {t('planning.wentWithTitle', { title: group.chosenTitle })}
      </p>
    );
  }
  if (canEdit) {
    return <TitleField taskNumber={taskNumber} sourceTitle={sourceTitle} group={group} />;
  }
  return (
    <p className="planning__goes">
      {group.chosenTitle === null
        ? t('planning.goesWithOwnTitle')
        : t('planning.goesWithTitle', { title: group.chosenTitle })}
    </p>
  );
}

/**
 * "Título": this task's title, or another planned for the rule's task only. Saved when the field
 * is left or Enter is pressed; Escape puts back what was saved. Clearing the field, or typing this
 * task's title back, gives the rule's task this task's title again (the API keeps no copy then).
 */
function TitleField({
  taskNumber,
  sourceTitle,
  group,
}: {
  taskNumber: number;
  sourceTitle: string;
  group: Group;
}) {
  const { t } = useTranslation();
  const fieldId = useId();
  const client = useQueryClient();
  const saved = group.chosenTitle ?? sourceTitle;
  const [draft, setDraft] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (title: string | null) =>
      api.setPlannedTitle(taskNumber, group.automationId, title),
    onSuccess: (planning) => {
      ownWrites.rememberPlanningSaved(taskNumber);
      client.setQueryData(keys.taskPlanning(taskNumber), planning);
      setDraft(null);
    },
  });

  const commit = () => {
    if (draft === null) return;
    const typed = draft.trim();
    if (typed === saved) {
      setDraft(null);
      return;
    }
    save.mutate(typed === '' ? null : typed);
  };

  return (
    <div className="planning__target planning__target--title">
      <label htmlFor={fieldId}>{t('planning.title')}</label>
      <input
        id={fieldId}
        className="input planning__title-input"
        value={draft ?? saved}
        placeholder={sourceTitle}
        disabled={save.isPending}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
          if (event.key === 'Escape') setDraft(null);
        }}
      />
      {group.chosenTitle !== null && (
        <small className="planning__target-note">{t('planning.titleChosenHere')}</small>
      )}
      {save.isError && (
        <span className="planning__error" role="alert">
          {save.error.message}
        </span>
      )}
    </div>
  );
}
