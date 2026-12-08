// The app's select field (owner rule 2026-12-08: every select has a search box and its list always
// opens below the field). It stands where a native <select> stood and is written like one: a
// value, the choices (each a value and its text), optionally in groups under a heading, and
// `onChange` with the picked value. The list, its search and its keyboard are SearchPicker's.
import { useTranslation } from 'react-i18next';
import { SearchPicker } from './SearchPicker.js';
import type { PickerSection } from './pickerSections.js';

/** One choice: the value the form keeps and the text the person reads. */
export type SelectChoice = { value: string; label: string };

/** Choices under a heading that cannot be picked (a client's name over its projects). */
export type SelectChoiceGroup = { heading: string | null; choices: readonly SelectChoice[] };

type SelectFieldProps = {
  /** The field's id, for a `<label htmlFor>` beside it. */
  id?: string;
  /** What the field and its list are ("Projeto"): their accessible name. */
  label: string;
  /** The visible label's id, when there is one: the field is then named by it and its value. */
  labelId?: string;
  value: string;
  onChange: (value: string) => void;
  /** The choices, without groups. */
  choices?: readonly SelectChoice[];
  /** The choices in groups; a group with a null heading shows its choices loose. */
  groups?: readonly SelectChoiceGroup[];
  /** What the field says while the value is none of the choices. */
  placeholder?: string;
  disabled?: boolean;
  /** The id of a hint under the field that screen readers read with it. */
  describedBy?: string;
  /** The form found the choice missing or wrong (aria-invalid). */
  invalid?: boolean;
  /** Keeps the list inside the dialog body that scrolls around the field (SearchPicker). */
  staysInScrollingArea?: boolean;
  /** Extra classes for the field, for a screen that sizes it. */
  className?: string;
};

type ChoiceOption = { id: string; name: string };

/** The choices as SearchPicker lists them: an option's id is the choice's value. */
function sectionsOf(
  choices: readonly SelectChoice[] | undefined,
  groups: readonly SelectChoiceGroup[] | undefined,
): PickerSection<ChoiceOption>[] {
  const allGroups = groups ?? [{ heading: null, choices: choices ?? [] }];
  return allGroups.map((group) => ({
    heading: group.heading,
    options: group.choices.map((choice) => ({ id: choice.value, name: choice.label })),
  }));
}

export function SelectField({
  id,
  label,
  labelId,
  value,
  onChange,
  choices,
  groups,
  placeholder = '',
  disabled = false,
  describedBy,
  invalid = false,
  staysInScrollingArea = false,
  className,
}: SelectFieldProps) {
  const { t } = useTranslation();
  return (
    <SearchPicker
      id={id}
      label={label}
      labelId={labelId}
      sections={sectionsOf(choices, groups)}
      chosenId={value}
      placeholder={placeholder}
      searchPlaceholder={t('picker.search')}
      onPick={onChange}
      disabled={disabled}
      describedBy={describedBy}
      invalid={invalid}
      staysInScrollingArea={staysInScrollingArea}
      fieldClassName={`input select-field search-picker__field ${className ?? ''}`}
    />
  );
}
