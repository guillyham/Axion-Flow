// A field that opens a searchable list: every select of the app (owner rule 2026-12-08), directly
// (the new-task form's Quadro, Etapa, Tipo and Projeto, the Automações' types) or through
// SelectField.tsx. A "Digite para procurar..." box on top, focused on opening, and the options
// under it, optionally in sections under a bold heading that cannot be picked; the search ignores
// case and accents and matches a heading too (pickerSections.ts). The chosen option is
// highlighted with a check before it. The field can look like a chip or a place in a header
// (`fieldClassName`, `fieldIcon`) and still be the same combobox.
//
// Keyboard (ARIA 1.2 combobox with a listbox popup): the field opens with a click, Enter, Space or
// ↓, or by typing on it, which starts the search with that letter. Focus then stays in the search
// box; ↑/↓ move the highlight through the options (headings are skipped), Enter picks, Esc closes
// and gives the focus back to the field. An option that cannot be picked stays in the list, dimmed,
// with its reason (`disabledReason`). The search and the sections live in pickerSections.ts.
//
// The task screen's summary opens the same list from a small icon button instead of a field
// (`iconButton`): the value is shown beside it, so the button only says what it changes.
//
// The list is fixed to the screen, inside the window, as the board's ⋯ menus are (PopoverMenu.tsx,
// screenPlacement.ts). Hanging inside its box instead, it was cut off at the edge of every modal
// and scrolling panel it opened in (owner report, 2026-12-03). Unlike those menus it always opens
// below its field, never over it (owner rule 2026-12-08: near the bottom of the screen Projeto
// opened upwards over the form): a field with too little room below is first scrolled up to the
// middle of what scrolls around it, which gets space at its end when the field is its last thing
// (makeRoomBelow.ts), and the list is as tall as the room left, scrolling inside.
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFixedMenu } from './PopoverMenu.js';
import { stepHighlight } from './boardSwitcherList.js';
import { scrollingAreaAround, windowArea } from './screenPlacement.js';
import { typesCharacter } from '../shortcuts/shortcuts.js';
import { Check, ChevronDown } from './icons.js';
import {
  matchingSections,
  pickableOptions,
  type PickerOption,
  type PickerSection,
} from './pickerSections.js';

type SearchPickerProps<Option extends PickerOption> = {
  /** The field's id, for the row's `<label htmlFor>`. */
  id?: string;
  /**
   * The row's label element: the field's name is then that label and the chosen value ("Tipo
   * Revisão"). Without it the field is named by `label` alone.
   */
  labelId?: string;
  /** What the field and its list are ("Tipo"). */
  label: string;
  /** Opens the list from an icon button named `label` ("Alterar tipo") instead of the field. */
  iconButton?: { label: string; icon: ReactNode };
  sections: readonly PickerSection<Option>[];
  chosenId: string | null;
  /** What the field says while nothing is chosen ("Tipo"). */
  placeholder: string;
  searchPlaceholder: string;
  onPick: (id: string) => void;
  /** What a row shows after the ✓; the name when left out. */
  renderOption?: (option: Option) => ReactNode;
  /**
   * Keeps the list within what shows of the box that scrolls around the field (a dialog's body),
   * so it never covers the dialog's footer (owner report 2026-12-03, Criar em outro quadro's ~100
   * types).
   */
  staysInScrollingArea?: boolean;
  /** A field that cannot be changed now (while its choice is being saved). */
  disabled?: boolean;
  /** The id of a hint under the field that screen readers read with it. */
  describedBy?: string;
  /** The form found the field's choice missing or wrong (aria-invalid). */
  invalid?: boolean;
  /** The field's look instead of a full-width input box (a chip, a place in a header). */
  fieldClassName?: string;
  /** An icon before the field's value. */
  fieldIcon?: ReactNode;
};

/** The list's narrowest width; under a wider field it takes the field's width. */
const FIXED_LIST_MIN_WIDTH = 340;

export function SearchPicker<Option extends PickerOption>({
  id,
  labelId,
  label,
  sections,
  chosenId,
  placeholder,
  searchPlaceholder,
  onPick,
  renderOption,
  iconButton,
  staysInScrollingArea = false,
  disabled = false,
  describedBy,
  invalid = false,
  fieldClassName = 'input new-task__select search-picker__field',
  fieldIcon,
}: SearchPickerProps<Option>) {
  const { t } = useTranslation();
  const listArea = () =>
    staysInScrollingArea ? scrollingAreaAround(popover.root.current) : windowArea();
  // Lined up with the field's left edge, where its text starts; always below it.
  const popover = useFixedMenu({ alignment: 'start', area: listArea, belowOnly: true });
  const idPrefix = useId();
  const valueId = `${idPrefix}-value`;
  const listId = `${idPrefix}-list`;
  const optionId = (option: PickerOption) => `${idPrefix}-option-${option.id}`;
  const [query, setQuery] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [listWidth, setListWidth] = useState(FIXED_LIST_MIN_WIDTH);

  const chosen = pickableOptions(sections).find((option) => option.id === chosenId) ?? null;
  const shownSections = matchingSections(sections, query);
  const results = pickableOptions(shownSections);
  const foundIndex = results.findIndex((option) => option.id === highlightedId);
  // A search that drops the highlighted option moves the highlight to the first result.
  const highlightedIndex = foundIndex === -1 && results.length > 0 ? 0 : foundIndex;
  const highlighted = results[highlightedIndex] ?? null;

  // Keep the highlighted option in sight as ↑/↓ move through a long list.
  const highlightedOptionId = popover.open && highlighted ? optionId(highlighted) : null;
  useEffect(() => {
    if (!highlightedOptionId) return;
    document.getElementById(highlightedOptionId)?.scrollIntoView({ block: 'nearest' });
  }, [highlightedOptionId]);

  /** Opens on the chosen option, so the list starts where the field is; `search` already typed. */
  const open = (search = '') => {
    const fieldWidth = popover.button.current?.offsetWidth ?? 0;
    setListWidth(Math.max(fieldWidth, FIXED_LIST_MIN_WIDTH));
    setQuery(search);
    setHighlightedId(chosenId);
    popover.setOpen(true);
  };

  const close = () => {
    popover.setOpen(false);
    popover.button.current?.focus();
  };

  const pick = (option: Option) => {
    if (option.disabledReason !== undefined) return;
    onPick(option.id);
    close();
  };

  const onFieldKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (popover.open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      open();
      return;
    }
    if (typesCharacter(event)) {
      event.preventDefault();
      open(event.key);
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 'down' : 'up';
      const next = stepHighlight(highlightedIndex, results.length, direction);
      setHighlightedId(results[next]?.id ?? null);
      return;
    }
    // Enter here picks; it must not save the form around the picker.
    if (event.key === 'Enter') {
      event.preventDefault();
      if (highlighted) pick(highlighted);
    }
  };

  const renderRow = (option: Option) => {
    const isChosen = option.id === chosenId;
    return (
      // Reached from the search box (aria-activedescendant), so a click on it must not take the
      // focus from the box.
      <div
        key={option.id}
        id={optionId(option)}
        role="option"
        aria-selected={isChosen}
        aria-disabled={option.disabledReason !== undefined || undefined}
        data-highlighted={option.id === highlighted?.id || undefined}
        className="search-picker__option"
        onMouseDown={(event) => event.preventDefault()}
        onMouseMove={() => setHighlightedId(option.id)}
        onClick={() => pick(option)}
      >
        <span className="search-picker__check" aria-hidden="true">
          {isChosen && <Check />}
        </span>
        {renderOption ? (
          renderOption(option)
        ) : (
          <span className="search-picker__name">{option.name}</span>
        )}
        {option.disabledReason !== undefined && (
          <span className="search-picker__reason">{option.disabledReason}</span>
        )}
      </div>
    );
  };

  return (
    <div
      className={iconButton ? 'search-picker search-picker--icon' : 'search-picker'}
      ref={popover.root}
      onKeyDown={popover.onKeyDown}
      // Tabbing out of the list closes it, as a click outside does.
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) popover.setOpen(false);
      }}
    >
      {iconButton ? (
        <button
          type="button"
          ref={popover.button}
          className="search-picker__icon-button"
          aria-label={iconButton.label}
          title={iconButton.label}
          aria-haspopup="listbox"
          aria-expanded={popover.open}
          aria-controls={popover.open ? listId : undefined}
          disabled={disabled}
          onClick={() => (popover.open ? popover.setOpen(false) : open())}
          onKeyDown={onFieldKeyDown}
        >
          {iconButton.icon}
        </button>
      ) : (
        <button
          type="button"
          id={id}
          ref={popover.button}
          role="combobox"
          className={fieldClassName}
          data-empty={chosen === null || undefined}
          aria-labelledby={labelId ? `${labelId} ${valueId}` : undefined}
          aria-label={labelId ? undefined : label}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={popover.open}
          aria-controls={popover.open ? listId : undefined}
          onClick={() => (popover.open ? popover.setOpen(false) : open())}
          onKeyDown={onFieldKeyDown}
        >
          {fieldIcon}
          {/* A name too long for the field is cut short with "…": the pointer reads it whole. */}
          <span className="search-picker__value" id={valueId} title={chosen?.name}>
            {chosen ? chosen.name : placeholder}
          </span>
          <ChevronDown />
        </button>
      )}
      {popover.open && (
        <div
          className="search-picker__popover"
          ref={popover.list}
          // Only the options scroll, inside the room left below the field: the search box on top
          // stays in sight however short that room is.
          style={{ ...popover.placement, width: listWidth, overflowY: 'hidden' }}
        >
          <input
            type="text"
            role="combobox"
            className="input search-picker__search"
            aria-label={searchPlaceholder}
            placeholder={searchPlaceholder}
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={highlightedOptionId ?? undefined}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlightedId(null);
            }}
            onKeyDown={onSearchKeyDown}
          />
          <div id={listId} role="listbox" aria-label={label} className="search-picker__list">
            {shownSections.map((section, index) => (
              <PickerGroup key={section.heading ?? index} heading={section.heading}>
                {section.options.map(renderRow)}
              </PickerGroup>
            ))}
          </div>
          {results.length === 0 && <p className="search-picker__empty">{t('picker.noMatch')}</p>}
        </div>
      )}
    </div>
  );
}

/** A section of the list: under its bold heading, or loose when it has none. */
function PickerGroup({ heading, children }: { heading: string | null; children: ReactNode }) {
  const headingId = useId();
  if (heading === null) return <>{children}</>;
  return (
    <div role="group" aria-labelledby={headingId}>
      <div role="presentation" id={headingId} className="search-picker__heading">
        {heading}
      </div>
      {children}
    </div>
  );
}
