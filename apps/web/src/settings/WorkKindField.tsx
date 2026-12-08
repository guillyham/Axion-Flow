// A task type's kind of work (Implementação, Revisão, Teste or none): the colour of its share in the
// sprint's Capacidade, where test work is apart from the sprint's hours (owner, 2026-12-03). A
// searchable select (SelectField.tsx), as every select is (owner rule 2026-12-08).
import { taskTypeWorkKinds, type TaskTypeWorkKind } from '@rr/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { SelectField, type SelectChoice } from '../components/SelectField.js';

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
  // A div, not a label around the field: a label would click the field again when an option of
  // its list is clicked, opening the list once more.
  return (
    <div className="stacked-field type-work-kind-field">
      <span className="stacked-field__label">{t('settings.types.workKind')}</span>
      <SelectField
        label={label}
        value={value ?? ''}
        choices={workKindChoices(t)}
        onChange={(chosen) => onChange(workKindOf(chosen))}
      />
    </div>
  );
}

/** Nenhum, then each kind of work. */
function workKindChoices(t: TFunction): SelectChoice[] {
  return [
    { value: '', label: t('settings.types.noWorkKind') },
    ...taskTypeWorkKinds.map((kind) => ({ value: kind, label: t(`capacity.balanceKind.${kind}`) })),
  ];
}

function workKindOf(value: string): TaskTypeWorkKind | null {
  return taskTypeWorkKinds.find((kind) => kind === value) ?? null;
}
