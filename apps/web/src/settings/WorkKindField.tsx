// A task type's kind of work (Implementação, Revisão, Teste or none): the colour of its share in the
// sprint's Capacidade, where test work is apart from the sprint's hours (owner, 2026-12-03).
import { taskTypeWorkKinds, type TaskTypeWorkKind } from '@rr/shared';
import { useTranslation } from 'react-i18next';

export function WorkKindField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: TaskTypeWorkKind | null;
  onChange: (value: TaskTypeWorkKind | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <label className="stacked-field type-work-kind-field">
      <span className="stacked-field__label">{t('settings.types.workKind')}</span>
      <select
        className="input"
        aria-label={label}
        value={value ?? ''}
        onChange={(event) => onChange(workKindOf(event.target.value))}
      >
        <option value="">{t('settings.types.noWorkKind')}</option>
        {taskTypeWorkKinds.map((kind) => (
          <option key={kind} value={kind}>
            {t(`capacity.balanceKind.${kind}`)}
          </option>
        ))}
      </select>
    </label>
  );
}

function workKindOf(value: string): TaskTypeWorkKind | null {
  return taskTypeWorkKinds.find((kind) => kind === value) ?? null;
}
