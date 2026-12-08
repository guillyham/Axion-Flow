// One filter of a custom report's filter screen, by kind (docs/reports.md, "Filtros"): a range is
// two inputs (dates, dates and times, numbers or text), a choice a searchable list of the column's
// values (SelectField), a multiple choice chips picked from that list, a text a pattern where % is
// any text. A choice whose values could not be listed is typed instead.
import type { CustomReportFilter, CustomReportFilterValue } from '@rr/shared';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../../components/SearchPicker.js';
import { SelectField } from '../../components/SelectField.js';
import { columnLabel } from './columnLabel.js';
import { toDateTimeInput } from './filterValues.js';

type FieldProps<Kind extends CustomReportFilter['kind']> = {
  filter: Extract<CustomReportFilter, { kind: Kind }>;
  label: string;
  value: CustomReportFilterValue;
  onChange: (value: CustomReportFilterValue) => void;
};

const INPUT_TYPES = { date: 'date', datetime: 'datetime-local', number: 'number', text: 'text' };

function RangeField({ filter, label, value, onChange }: FieldProps<'range'>) {
  const { t } = useTranslation();
  const labelId = useId();
  const range = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
  const type = INPUT_TYPES[filter.valueType];
  const shown = (end: string | null | undefined) =>
    filter.valueType === 'datetime' ? toDateTimeInput(end ?? null) : (end ?? '');
  const change = (end: 'from' | 'to', text: string) =>
    onChange({
      from: range?.from ?? null,
      to: range?.to ?? null,
      [end]: text === '' ? null : text,
    });
  return (
    <div
      className="reports__field custom-report__range-field"
      role="group"
      aria-labelledby={labelId}
    >
      <span id={labelId}>{label}</span>
      <div className="custom-report__range">
        {(['from', 'to'] as const).map((end) => (
          <label key={end}>
            <small>{t(`reports.custom.filters.${end}`)}</small>
            <input
              type={type}
              step={filter.valueType === 'number' ? 'any' : undefined}
              aria-label={t(`reports.custom.filters.${end}Label`, { label })}
              value={shown(range?.[end])}
              onChange={(event) => change(end, event.target.value)}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function ChoiceField({ filter, label, value, onChange }: FieldProps<'choice'>) {
  const { t } = useTranslation();
  const id = useId();
  const chosen = typeof value === 'string' ? value : '';
  if (filter.options === null) {
    return (
      <div className="reports__field">
        <label htmlFor={id}>{label}</label>
        <input id={id} value={chosen} onChange={(event) => onChange(event.target.value)} />
      </div>
    );
  }
  // The SQL's own value stays choosable even when the view no longer has it.
  const options =
    filter.options.includes(chosen) || chosen === '' ? filter.options : [chosen, ...filter.options];
  const choices = [
    { value: '', label: t('reports.custom.filters.all') },
    ...options.map((option) => ({ value: option, label: option })),
  ];
  return (
    <div className="reports__field">
      <label htmlFor={id}>{label}</label>
      <SelectField
        id={id}
        label={label}
        value={chosen}
        choices={choices}
        onChange={(value) => onChange(value || null)}
      />
    </div>
  );
}

function MultipleField({ filter, label, value, onChange }: FieldProps<'multiple'>) {
  const { t } = useTranslation();
  const labelId = useId();
  const [typed, setTyped] = useState('');
  const chosen = Array.isArray(value) ? value : [];
  const add = (option: string) => {
    if (option !== '' && !chosen.includes(option)) onChange([...chosen, option]);
  };
  return (
    <div className="reports__field reports__tags">
      <span id={labelId}>{label}</span>
      {filter.options === null ? (
        <input
          aria-labelledby={labelId}
          placeholder={t('reports.custom.filters.typeValue')}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            add(typed.trim());
            setTyped('');
          }}
        />
      ) : (
        <SearchPicker
          label={label}
          labelId={labelId}
          chosenId={null}
          placeholder={t('reports.custom.filters.choose')}
          searchPlaceholder={t('reports.search')}
          sections={[
            {
              heading: null,
              options: filter.options
                .filter((option) => !chosen.includes(option))
                .map((option) => ({ id: option, name: option })),
            },
          ]}
          onPick={add}
        />
      )}
      <div className="reports__chips">
        {chosen.map((option) => (
          <button
            type="button"
            className="reports__chip"
            key={option}
            aria-label={t('reports.custom.filters.removeValue', { value: option })}
            onClick={() => onChange(chosen.filter((each) => each !== option))}
          >
            {option} ×
          </button>
        ))}
      </div>
    </div>
  );
}

function TextField({ label, value, onChange }: FieldProps<'text'>) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="reports__field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => onChange(event.target.value)}
      />
      <small>{t('reports.custom.filters.textHint')}</small>
    </div>
  );
}

export function CustomReportFilterField({
  filter,
  value,
  onChange,
}: {
  filter: CustomReportFilter;
  value: CustomReportFilterValue;
  onChange: (value: CustomReportFilterValue) => void;
}) {
  const label = columnLabel(filter.column);
  const props = { label, value, onChange };
  if (filter.kind === 'range') return <RangeField filter={filter} {...props} />;
  if (filter.kind === 'choice') return <ChoiceField filter={filter} {...props} />;
  if (filter.kind === 'multiple') return <MultipleField filter={filter} {...props} />;
  return <TextField filter={filter} {...props} />;
}
