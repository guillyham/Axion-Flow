// The new-task form's footer (docs/design/new-task/new-task.html): the Ctrl+Enter hint, then
// "Criar e começar outra" and "Criar tarefa". There is no Descartar (owner, 2026-11-28): × and Esc
// close the form.
import { useTranslation } from 'react-i18next';

export function NewTaskFooter({
  canSave,
  onSaveAndNew,
}: {
  canSave: boolean;
  onSaveAndNew: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="new-task__foot">
      <span className="new-task__hint">
        <kbd>Ctrl</kbd> + <kbd>Enter</kbd> {t('newTask.saveHint')}
      </span>
      <button
        type="button"
        className="button button--ghost new-task__again"
        disabled={!canSave}
        onClick={onSaveAndNew}
      >
        {t('newTask.saveAndNew')}
      </button>
      <button type="submit" className="button" disabled={!canSave}>
        {t('newTask.save')}
      </button>
    </div>
  );
}
