// A short list of chosen things as chips, each with its ×, and a dashed "+ Equipe" that opens the
// searchable list (SearchPicker.tsx) of the rest. Board Configurações › Acesso and Novo quadro use
// it for teams and people (owner choice B3, 2026-12-03): only what is chosen shows, instead of a
// wall of checkboxes with every team and person of the company.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Close } from './icons.js';
import type { PickerOption } from './pickerSections.js';
import { SearchPicker } from './SearchPicker.js';

export type Chip = {
  id: string;
  name: string;
  /** A short badge after the name ("Administrador", "Bloqueada"). */
  note?: string;
  /** False for a chip that has to stay (the board's last admin); `keepReason` says why. */
  canRemove: boolean;
  keepReason?: string;
};

export function ChipPicker({
  label,
  hint,
  chips,
  options,
  addLabel,
  addText,
  removeLabel,
  onAdd,
  onRemove,
  disabled = false,
  emptyText,
}: {
  /** What the chips are ("Equipes"); it names the group and the list that adds to it. */
  label: string;
  hint?: ReactNode;
  chips: readonly Chip[];
  /** What can still be added. */
  options: readonly PickerOption[];
  /** The add button's accessible name ("Adicionar equipe"). */
  addLabel: string;
  /** Its visible text ("+ Equipe"). */
  addText: string;
  /** The × button's accessible name for one chip ("Tirar Produto"). */
  removeLabel: (chip: Chip) => string;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  /** Turns the × buttons off while a change is being saved. */
  disabled?: boolean;
  /** Said when there are no chips ("Nenhuma equipe"). */
  emptyText?: string;
}) {
  const { t } = useTranslation();

  return (
    <section className="chip-picker" aria-label={label}>
      <h3 className="form-label chip-picker__label">{label}</h3>
      {hint && <p className="chip-picker__hint">{hint}</p>}
      <ul className="chip-picker__chips">
        {chips.length === 0 && emptyText && <li className="chip-picker__empty">{emptyText}</li>}
        {chips.map((chip) => (
          <li key={chip.id} className="chip-picker__chip">
            <span className="chip-picker__name" title={chip.name}>
              {chip.name}
            </span>
            {chip.note && <span className="chip-picker__note">{chip.note}</span>}
            <button
              type="button"
              className="chip-picker__remove"
              aria-label={removeLabel(chip)}
              title={chip.canRemove ? removeLabel(chip) : chip.keepReason}
              disabled={disabled || !chip.canRemove}
              onClick={() => onRemove(chip.id)}
            >
              <Close />
            </button>
          </li>
        ))}
        {options.length > 0 && (
          <li className="chip-picker__add">
            <SearchPicker
              label={label}
              iconButton={{ label: addLabel, icon: addText }}
              sections={[{ heading: null, options: [...options] }]}
              chosenId={null}
              placeholder={addLabel}
              searchPlaceholder={t('picker.search')}
              onPick={onAdd}
            />
          </li>
        )}
      </ul>
    </section>
  );
}
