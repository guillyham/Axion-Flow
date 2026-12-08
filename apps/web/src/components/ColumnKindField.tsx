// "Tipo da coluna": what the column does to the tasks in it (columnKinds.ts), shared by "Nova
// coluna" and "Editar coluna", as a searchable select (SelectField.tsx). `onlyDelivering` keeps
// the board's last done column a done one by offering only the done kinds; `disabled` shows the
// type of a column whose type cannot change (the Backlog).
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { COLUMN_KINDS, isDeliveringKind, type ColumnKind } from '../board/columnKinds.js';
import { SelectField, type SelectChoice } from './SelectField.js';

export function ColumnKindField({
  label,
  kind,
  onChange,
  onlyDelivering = false,
  disabled = false,
  className = 'form-field',
  selectClassName,
}: {
  label: string;
  kind: ColumnKind;
  onChange: (kind: ColumnKind) => void;
  onlyDelivering?: boolean;
  disabled?: boolean;
  className?: string;
  /** Extra classes for the field, for a form that sizes it. */
  selectClassName?: string;
}) {
  const { t } = useTranslation();
  const fieldId = useId();
  // The list has no disabled rows, so the kinds that cannot be chosen are left out.
  const kinds = onlyDelivering ? COLUMN_KINDS.filter(isDeliveringKind) : COLUMN_KINDS;
  const choices: SelectChoice[] = kinds.map((option) => ({
    value: option,
    label: t(`columnKind.${option}`),
  }));
  return (
    // A div, not a wrapping label: a click on an option inside a label would reopen the list.
    <div className={className}>
      <label htmlFor={fieldId}>{label}</label>
      <SelectField
        id={fieldId}
        label={label}
        className={selectClassName}
        value={kind}
        choices={choices}
        disabled={disabled}
        onChange={(value) => onChange(value as ColumnKind)}
      />
    </div>
  );
}
