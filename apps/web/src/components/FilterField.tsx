// One field of the filter sidebar (board.dc.html): its name, then a button with what is picked
// ("Você, Ana Lima", or "Qualquer pessoa" when nothing is) that opens the list of choices.
// The button's border turns blue while the field filters. The first choice clears the field. A
// field that takes several values keeps its list open while they are ticked; a field with one
// value closes it on the pick. Arrows walk the list, Esc closes it (PopoverMenu.tsx).
// Tipo has some fifty values and Projeto and Responsável grow with the company, so a field that
// takes several values opens with a "Digite para procurar..." box on top, focused, as the
// searchable pickers do (SearchPicker.tsx): typing narrows the list, ignoring case and accents,
// and ↓ goes from the box into the list.
import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { matchesSearch } from '../settings/listFilter.js';
import { ChevronDownSmall } from './icons.js';
import { moveFocusWithArrows, useFixedMenu } from './PopoverMenu.js';

export type FilterChoice = { id: string; name: string };

export function FilterField({
  label,
  anyLabel,
  choices,
  selectedIds,
  multiple,
  onChange,
}: {
  label: string;
  /** The value when nothing is picked, and the list's first choice. */
  anyLabel: string;
  choices: readonly FilterChoice[];
  selectedIds: readonly string[];
  multiple: boolean;
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const menu = useFixedMenu({ belowOnly: true });
  const labelId = useId();
  const [query, setQuery] = useState('');
  const picked = choices.filter((choice) => selectedIds.includes(choice.id));
  const value = picked.length > 0 ? picked.map((choice) => choice.name).join(', ') : anyLabel;
  const itemRole = multiple ? 'menuitemcheckbox' : 'menuitemradio';
  // The date fields offer a handful of windows: nothing to search there.
  const isSearchable = multiple;
  const shownChoices = choices.filter((choice) => matchesSearch([choice.name], query));

  const toggle = () => {
    setQuery('');
    menu.toggle();
  };

  const pick = (id: string) => {
    if (!multiple) {
      menu.choose(() => onChange([id]));
      menu.button.current?.focus();
      return;
    }
    const next = selectedIds.includes(id)
      ? selectedIds.filter((each) => each !== id)
      : [...selectedIds, id];
    onChange(next);
  };

  const clear = () => {
    menu.choose(() => onChange([]));
    menu.button.current?.focus();
  };

  return (
    <div className="filter-field" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <span className="filter-field__label" id={labelId}>
        {label}
      </span>
      <button
        type="button"
        ref={menu.button}
        className={picked.length > 0 ? 'filter-field__button is-active' : 'filter-field__button'}
        aria-label={`${label}: ${value}`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menu.menuId : undefined}
        onClick={toggle}
      >
        <span className="filter-field__value">{value}</span>
        <ChevronDownSmall />
      </button>
      {menu.open && (
        <div className="menu filter-field__popover" ref={menu.list} style={menu.placement}>
          {isSearchable && (
            <input
              type="text"
              className="input search-picker__search filter-field__search"
              aria-label={t('filters.searchChoices', { field: label })}
              placeholder={t('picker.search')}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => enterTheList(event)}
            />
          )}
          <div
            className="filter-field__list"
            role="menu"
            id={menu.menuId}
            aria-labelledby={labelId}
            onKeyDown={moveFocusWithArrows}
          >
            <button
              type="button"
              role="menuitemradio"
              className="menu__item"
              aria-checked={picked.length === 0}
              autoFocus={!isSearchable}
              onClick={clear}
            >
              {anyLabel}
            </button>
            {shownChoices.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role={itemRole}
                className="menu__item"
                aria-checked={selectedIds.includes(choice.id)}
                onClick={() => pick(choice.id)}
              >
                {choice.name}
              </button>
            ))}
          </div>
          {shownChoices.length === 0 && (
            <p className="search-picker__empty">{t('picker.noMatch')}</p>
          )}
        </div>
      )}
    </div>
  );
}

/** ↓ in the search box moves to the first choice that matches (past "Qualquer…"). */
function enterTheList(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'ArrowDown') return;
  event.preventDefault();
  const list = event.currentTarget.nextElementSibling;
  const items = list?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]');
  const firstMatch = items?.[1] ?? items?.[0];
  firstMatch?.focus();
}
