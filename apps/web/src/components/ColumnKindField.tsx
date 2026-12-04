// "Tipo da coluna": what the column does to the tasks in it (columnKinds.ts), shared by "Nova
// coluna" and "Editar coluna". `onlyDelivering` keeps the board's last done column a done one;
// `disabled` shows the type of a column whose type cannot change (the Backlog).
import { useTranslation } from 'react-i18next';
import { COLUMN_KINDS, isDeliveringKind, type ColumnKind } from '../board/columnKinds.js';

export function ColumnKindField({
  label,
  kind,
  onChange,
  onlyDelivering = false,
  disabled = false,
  className = 'form-field',
  selectClassName = 'input',
}: {
  label: string;
  kind: ColumnKind;
  onChange: (kind: ColumnKind) => void;
  onlyDelivering?: boolean;
  disabled?: boolean;
  className?: string;
  selectClassName?: string;
}) {
  const { t } = useTranslation();
  return (
    <label className={className}>
      {label}
      <select
        className={selectClassName}
        value={kind}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as ColumnKind)}
      >
        {COLUMN_KINDS.map((option) => (
          <option
            key={option}
            value={option}
            disabled={onlyDelivering && !isDeliveringKind(option)}
          >
            {t(`columnKind.${option}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
