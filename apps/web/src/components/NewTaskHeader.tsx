// The new-task form's header: what the form is ("Nova tarefa", and for "Criar a partir desta" the
// task it starts from), the fields that say where the task goes and what it is (NewTaskFields),
// then ×. One line when the form has its full width; in a narrower window the fields go under the
// heading, side by side, and on a phone two by two (new-task.css), with × always at the top right.
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Close } from './icons.js';
import { NewTaskFields } from './NewTaskFields.js';

export function NewTaskHeader({
  createdFromNumber,
  onClose,
  ...fields
}: {
  /** The task this one is made from ("Criar a partir desta"), until the first one is saved. */
  createdFromNumber: number | undefined;
  onClose: () => void;
} & ComponentProps<typeof NewTaskFields>) {
  const { t } = useTranslation();
  return (
    <div className="new-task__head">
      <h2 className="new-task__heading">
        {t('newTask.heading')}
        {createdFromNumber !== undefined && (
          <>
            {' '}
            <span className="new-task__source">
              {t('newTask.source', { number: createdFromNumber })}
            </span>
          </>
        )}
      </h2>
      <NewTaskFields {...fields} />
      <button
        type="button"
        className="icon-button new-task__close"
        aria-label={t('dialog.close')}
        title={t('dialog.close')}
        onClick={onClose}
      >
        <Close />
      </button>
    </div>
  );
}
