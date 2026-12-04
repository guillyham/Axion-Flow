// A small labelled searchable field of the automation builder ("Coluna", "Pessoa"): the label
// beside the field, which opens the app's searchable list (SearchPicker.tsx), in sections when
// given (columns under their board).
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { PickerOption, PickerSection } from '../../components/pickerSections.js';
import { SearchPicker } from '../../components/SearchPicker.js';

export function PickerField({
  label,
  sections,
  chosenId,
  placeholder,
  onPick,
}: {
  label: string;
  sections: readonly PickerSection<PickerOption>[];
  chosenId: string | null;
  placeholder: string;
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const fieldId = useId();
  const labelId = useId();
  return (
    <span className="personal-automations__picker-field">
      <label id={labelId} htmlFor={fieldId} className="personal-automations__param-label">
        {label}
      </label>
      <SearchPicker
        id={fieldId}
        labelId={labelId}
        label={label}
        sections={sections}
        chosenId={chosenId}
        placeholder={placeholder}
        searchPlaceholder={t('picker.search')}
        onPick={onPick}
      />
    </span>
  );
}
