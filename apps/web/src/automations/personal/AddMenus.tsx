// The builder's dashed add buttons: "+ Quadro", "+ Tag", "+ Urgente"… under step 2, "Se", and
// "+ Ação" under step 3. Those that point at a thing open the app's searchable list (columns under
// their board); those with a few fixed answers ("urgente" / "não urgente", the action kinds) open
// a menu.
import { useTranslation } from 'react-i18next';
import type { PickerOption, PickerSection } from '../../components/pickerSections.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from '../../components/PopoverMenu.js';
import { SearchPicker } from '../../components/SearchPicker.js';

/** "+ Quadro": picks one thing from a searchable list. */
export function AddByPicker({
  text,
  label,
  sections,
  onPick,
}: {
  /** The button's text ("+ Quadro"). */
  text: string;
  /** Its accessible name ("Só num quadro"). */
  label: string;
  sections: readonly PickerSection<PickerOption>[];
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <SearchPicker
      label={label}
      iconButton={{ label, icon: text }}
      sections={sections}
      chosenId={null}
      placeholder={label}
      searchPlaceholder={t('picker.search')}
      onPick={onPick}
    />
  );
}

/** "+ Urgente", "+ Ação": picks one of a few answers from a menu. */
export function AddByChoice<Choice extends string>({
  text,
  label,
  choices,
  choiceText,
  onPick,
  disabled = false,
  title,
}: {
  text: string;
  label: string;
  choices: readonly Choice[];
  choiceText: (choice: Choice) => string;
  onPick: (choice: Choice) => void;
  disabled?: boolean;
  /** Why the button is off, when it is. */
  title?: string;
}) {
  // Placed from its measured size, inside the window (useScreenPlacement.ts).
  const menu = useFixedMenu();
  return (
    <div className="personal-automations__menu" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        ref={menu.button}
        className="personal-automations__add"
        aria-label={label}
        title={title}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menu.menuId : undefined}
        onClick={menu.toggle}
      >
        {text}
      </button>
      {menu.open && (
        <div
          className="menu"
          role="menu"
          id={menu.menuId}
          aria-label={label}
          ref={menu.list}
          style={menu.placement}
          onKeyDown={moveFocusWithArrows}
        >
          {choices.map((choice, index) => (
            <MenuItem
              key={choice}
              autoFocus={index === 0}
              onSelect={() => menu.choose(() => onPick(choice))}
            >
              {choiceText(choice)}
            </MenuItem>
          ))}
        </div>
      )}
    </div>
  );
}
