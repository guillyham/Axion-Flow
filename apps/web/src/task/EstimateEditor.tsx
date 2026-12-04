// Changing a task's estimate from Tempo trabalhado: the same Estimativa / Contínua field as the
// new-task form, opened in place, with Salvar and Cancelar. Esc cancels. Salvar sends both
// `estimateMinutes` and `isOngoing`, so the API never sees an ongoing task with an estimate.
import type { TaskResponse } from '@rr/shared';
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { EstimateField } from '../components/EstimateField.js';
import { estimateChanges, formatEstimateInput, type EstimateChanges } from './estimate.js';

export function EstimateEditor({
  task,
  onSave,
  onClose,
}: {
  task: Pick<TaskResponse, 'estimateMinutes' | 'isOngoing'>;
  onSave: (changes: EstimateChanges) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const [text, setText] = useState(formatEstimateInput(task.estimateMinutes));
  const [isOngoing, setOngoing] = useState(task.isOngoing);
  const changes = estimateChanges(text, isOngoing);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (changes === null) return;
    onSave(changes);
    onClose();
  };

  // Handled here: a mini task window around the editor must not close on the same Esc.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    onClose();
  };

  return (
    <form className="estimate-editor" onSubmit={submit} onKeyDown={onKeyDown}>
      <label className="estimate-editor__label" htmlFor={inputId}>
        {t('estimate.label')}
      </label>
      <EstimateField
        inputId={inputId}
        text={text}
        isOngoing={isOngoing}
        onChange={(nextText, nextOngoing) => {
          setText(nextText);
          setOngoing(nextOngoing);
        }}
      />
      <span className="estimate-editor__actions">
        <button type="submit" className="button" disabled={changes === null}>
          {t('estimate.save')}
        </button>
        <button type="button" className="button button--ghost" onClick={onClose}>
          {t('estimate.cancel')}
        </button>
      </span>
    </form>
  );
}
