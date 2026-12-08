// The field buttons of eu.dc.html (Situação, Ordenar, Quais tarefas, Ordenar por, Equipe, Etapa):
// a field showing the current choice that opens a searchable list under it. The field keeps the
// Eu screen's look (eu.css `.picker__button`); the list, its search box and its keyboard are
// SearchPicker's, like every select of the app (owner rule 2026-12-08: each has quick search and
// its list always opens below). Options can be split into headed groups (Etapa: open and delivered
// stages). SearchPicker fixes the list to the screen, so a scrolling area around the field (the
// task list of Ajustar horas) cannot cut it off.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../components/SearchPicker.js';
import type { PickerSection } from '../components/pickerSections.js';

export type PickerOption<T extends string> = { value: T; label: string };
export type PickerGroup<T extends string> = { heading: string | null; options: PickerOption<T>[] };

type ListOption = { id: string; name: string };

/** The groups as SearchPicker lists them: an option's id is its value. */
function sectionsOf<T extends string>(groups: PickerGroup<T>[]): PickerSection<ListOption>[] {
  return groups.map((group) => ({
    heading: group.heading,
    options: group.options.map((option) => ({ id: option.value, name: option.label })),
  }));
}

export function ListPicker<T extends string>({
  label,
  value,
  groups,
  onChange,
  icon,
  className,
}: {
  /** The accessible name of the field and of its list. */
  label: string;
  value: T;
  groups: PickerGroup<T>[];
  onChange: (value: T) => void;
  /** An icon before the field's value (Ordenar's lines). */
  icon?: ReactNode;
  /** Classes for the box around the field, for a screen that sizes it. */
  className?: string;
}) {
  const { t } = useTranslation();
  // Hands the caller its own typed value back, not SearchPicker's plain string.
  const pick = (id: string) => {
    const picked = groups.flatMap((group) => group.options).find((option) => option.value === id);
    if (picked) onChange(picked.value);
  };

  return (
    <div className={`picker ${className ?? ''}`}>
      <SearchPicker
        label={label}
        sections={sectionsOf(groups)}
        chosenId={value}
        placeholder=""
        searchPlaceholder={t('picker.search')}
        onPick={pick}
        fieldClassName="picker__button"
        fieldIcon={icon}
      />
    </div>
  );
}

/** A picker without group headings. */
export function plainGroups<T extends string>(options: PickerOption<T>[]): PickerGroup<T>[] {
  return [{ heading: null, options }];
}
