// A field that opens a searchable list (the new-task form's Quadro, Etapa, Tipo and Projeto, the
// Automações' types): a "Digite para procurar..." box on top, focused on opening, and the options
// under it, optionally in sections under a bold heading that cannot be picked. The chosen option is
// highlighted with a check before it. The field can look like a chip or a place in a header
// (`fieldClassName`, `fieldIcon`) and still be the same combobox.
//
// Keyboard (ARIA 1.2 combobox with a listbox popup): the field opens with a click, Enter, Space
// or ↓. Focus then stays in the search box; ↑/↓ move the highlight through the options (headings
// are skipped), Enter picks, Esc closes and gives the focus back to the field. The search and the
// sections live in pickerSections.ts.
//
// The task screen's summary opens the same list from a small icon button instead of a field
// (`iconButton`): the value is shown beside it, so the button only says what it changes.
//
// The list is fixed to the screen, under the button or over it, inside the window, as the
// board's ⋯ menus are (PopoverMenu.tsx, screenPlacement.ts). Hanging inside its box instead, it
// was cut off at the edge of every modal and scrolling panel it opened in (owner report,
// 2026-12-03).
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFixedMenu } from './PopoverMenu.js';
import { stepHighlight } from './boardSwitcherList.js';
import { scrollingAreaAround } from './screenPlacement.js';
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
  /** The row's label ("Tipo"), which names the field and its list. */
  labelId?: string;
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
   * opening downwards whenever a useful part of it fits there, so it never covers the dialog's
   * header (owner report 2026-12-03, Criar em outro quadro's ~100 types).
   */
  staysInScrollingArea?: boolean;
  /** The field's look instead of a full-width input box (a chip, a place in a header). */
  fieldClassName?: string;
  /** An icon before the field's value. */
  fieldIcon?: ReactNode;
};

/** Below the field, room for the search box and a few options is enough to open downwards. */
const ENOUGH_ROOM_BELOW = 240;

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
  fieldClassName = 'input new-task__select search-picker__field',
  fieldIcon,
}: SearchPickerProps<Option>) {
  const { t } = useTranslation();
  // Lined up with the field's left edge, where its text starts.
  const popover = useFixedMenu(
    staysInScrollingArea
      ? {
          alignment: 'start',
          area: () => scrollingAreaAround(popover.root.current),
          enoughBelow: ENOUGH_ROOM_BELOW,
        }
      : { alignment: 'start' },
  );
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

  /** Opens on the chosen option, so the list starts where the field is. */
  const open = () => {
    const fieldWidth = popover.button.current?.offsetWidth ?? 0;
    setListWidth(Math.max(fieldWidth, FIXED_LIST_MIN_WIDTH));
    setQuery('');
    setHighlightedId(chosenId);
    popover.setOpen(true);
  };

  const close = () => {
    popover.setOpen(false);
    popover.button.current?.focus();
  };

  const pick = (option: Option) => {
    onPick(option.id);
    close();
  };

  const onFieldKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' || popover.open) return;
    event.preventDefault();
    open();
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
          aria-labelledby={`${labelId} ${valueId}`}
          aria-haspopup="listbox"
          aria-expanded={popover.open}
          aria-controls={popover.open ? listId : undefined}
          onClick={() => (popover.open ? popover.setOpen(false) : open())}
          onKeyDown={onFieldKeyDown}
        >
          {fieldIcon}
          <span className="search-picker__value" id={valueId}>
            {chosen ? chosen.name : placeholder}
          </span>
          <ChevronDown />
        </button>
      )}
      {popover.open && (
        <div
          className="search-picker__popover"
          ref={popover.list}
          style={{ ...popover.placement, width: listWidth }}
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
