// One task in "Ajustar horas" (eu-adj.html): project, number and title, the change waiting to be
// saved (with × to undo it), the hours it will have that day, + and −. Pressing + or − opens the
// editor under it: the hours, the team and the stage the time belongs to.
import type { TaskListRowResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { AdjustEditor } from './AdjustEditor.js';
import { addChange, withoutChange, type AdjustDraft } from './adjustDraft.js';
import { formatMinutesAsHours } from '../time/durationText.js';

export function AdjustTaskRow({
  task,
  projectName,
  counted,
  draft,
  onChange,
  editingMode,
  onEdit,
}: {
  task: TaskListRowResponse;
  projectName: string;
  /** Minutes the task already has that day. */
  counted: number;
  draft: AdjustDraft;
  onChange: (draft: AdjustDraft) => void;
  editingMode: 'add' | 'remove' | null;
  onEdit: (mode: 'add' | 'remove' | null) => void;
}) {
  const { t } = useTranslation();
  const change = draft[task.number];
  const delta = change?.minutes ?? 0;
  const total = Math.max(0, counted + delta);

  return (
    <div
      role="listitem"
      className="eu-adjust-task"
      data-editing={editingMode !== null || undefined}
    >
      <div className="eu-adjust-task__row">
        <div className="eu-adjust-task__text">
          <div className="eu-adjust-task__project">{projectName.toUpperCase()}</div>
          <div className="eu-adjust-task__title">
            <span className="eu-adjust-task__number">#{task.number}</span> {task.title}
          </div>
        </div>
        {delta !== 0 && (
          <span className="eu-adjust-task__delta" data-sign={delta > 0 ? 'plus' : 'minus'}>
            {(delta > 0 ? '+' : '−') + formatMinutesAsHours(Math.abs(delta))}
            <button
              type="button"
              aria-label={t('eu.adjust.undo', { number: task.number })}
              onClick={() => onChange(withoutChange(draft, task.number))}
            >
              ×
            </button>
          </span>
        )}
        <span className="eu-adjust-task__hours">{formatMinutesAsHours(total)}</span>
        <button
          type="button"
          className="eu-adjust-task__step"
          aria-label={t('eu.adjust.add', { number: task.number })}
          title={t('eu.adjust.addTitle')}
          onClick={() => onEdit('add')}
        >
          +
        </button>
        <button
          type="button"
          className="eu-adjust-task__step"
          aria-label={t('eu.adjust.remove', { number: task.number })}
          title={t('eu.adjust.removeTitle')}
          disabled={total <= 0}
          onClick={() => onEdit('remove')}
        >
          −
        </button>
      </div>
      {editingMode !== null && (
        <AdjustEditor
          task={task}
          mode={editingMode}
          onCancel={() => onEdit(null)}
          onCommit={({ minutes, teamId, stageId }) => {
            const signed = editingMode === 'remove' ? -minutes : minutes;
            onChange(
              addChange(draft, {
                taskNumber: task.number,
                minutes: signed,
                counted,
                teamId,
                stageId,
              }),
            );
            onEdit(null);
          }}
        />
      )}
    </div>
  );
}
