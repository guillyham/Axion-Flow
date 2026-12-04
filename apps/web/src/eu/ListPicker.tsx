// The field buttons of eu.dc.html (Situação, Quadro, Ordenar, Quais tarefas, Equipe, Etapa): a
// button showing the current choice that opens a listbox under it. Arrow keys walk the options,
// Enter or a click picks one, Esc or a click outside closes it and gives focus back to the
// button. Options can be split into headed groups (Etapa: open and delivered stages), and a
// search field can narrow them. A floating picker's list is fixed to the screen (pickerPlacement.ts),
// for pickers inside a scrolling area that would otherwise cut the list off.
import { foldedForSearch } from '@rr/shared';
import {
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Search } from '../components/icons.js';
import { usePopover } from '../task/usePopover.js';
import { pickerPlacement } from './pickerPlacement.js';

/** The list's tallest (its max-height in eu.css), the room it needs below before opening above. */
const LIST_HEIGHT = 320;

export type PickerOption<T extends string> = { value: T; label: string };
export type PickerGroup<T extends string> = { heading: string | null; options: PickerOption<T>[] };

/** Up and down arrows walk the enabled options, wrapping at the ends. */
function moveBetweenOptions(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const current = options.indexOf(document.activeElement as HTMLButtonElement);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  const next = current === -1 ? (step === 1 ? 0 : options.length - 1) : current + step;
  options[(next + options.length) % options.length]?.focus();
}

function matches(label: string, search: string): boolean {
  return foldedForSearch(label).includes(foldedForSearch(search.trim()));
}

export function ListPicker<T extends string>({
  label,
  value,
  groups,
  onChange,
  icon,
  searchable = false,
  className,
  floating = false,
}: {
  /** The accessible name of the button and of its list. */
  label: string;
  value: T;
  groups: PickerGroup<T>[];
  onChange: (value: T) => void;
  icon?: ReactNode;
  searchable?: boolean;
  className?: string;
  /**
   * The list is fixed to the screen and follows the button, under it or over it as there is room:
   * for pickers inside a scrolling area (Equipe and Etapa in Ajustar horas), which clips the rest.
   */
  floating?: boolean;
}) {
  const { t } = useTranslation();
  const popover = usePopover();
  const listId = useId();
  const [search, setSearch] = useState('');
  const floatingList = useFloatingPlacement(floating && popover.open, popover.button);
  const current = groups.flatMap((group) => group.options).find((option) => option.value === value);

  const choose = (next: T) => {
    onChange(next);
    popover.setOpen(false);
    popover.button.current?.focus();
  };
  const toggle = () => {
    setSearch('');
    if (floating && !popover.open) floatingList.placeNow();
    popover.setOpen(!popover.open);
  };

  return (
    <div className={`picker ${className ?? ''}`} ref={popover.root} onKeyDown={popover.onKeyDown}>
      <button
        type="button"
        className="picker__button"
        ref={popover.button}
        aria-haspopup="listbox"
        aria-expanded={popover.open}
        aria-controls={popover.open ? listId : undefined}
        aria-label={label}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !popover.open) {
            event.preventDefault();
            toggle();
          }
        }}
      >
        {icon}
        <span className="picker__value">{current?.label ?? ''}</span>
        <ChevronDown />
      </button>
      {popover.open && (
        <div
          className="picker__popover"
          style={floating ? floatingList.placement : undefined}
          onKeyDown={moveBetweenOptions}
        >
          {searchable && (
            <label className="picker__search">
              <Search />
              <input
                aria-label={t('eu.adjust.stageSearch')}
                placeholder={t('eu.adjust.stageSearch')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                autoFocus
              />
            </label>
          )}
          <div role="listbox" id={listId} aria-label={label}>
            {groups.map((group, index) => {
              const options = group.options.filter((option) => matches(option.label, search));
              return (
                <div
                  role="group"
                  key={group.heading ?? index}
                  aria-label={group.heading ?? undefined}
                >
                  {group.heading && (
                    <div className="picker__heading" aria-hidden="true">
                      {group.heading}
                    </div>
                  )}
                  {options.map((option) => (
                    <button
                      type="button"
                      role="option"
                      key={option.value}
                      className="picker__option"
                      aria-selected={option.value === value}
                      autoFocus={!searchable && option.value === value}
                      onClick={() => choose(option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Where a floating list goes for its button, now. */
function placeUnder(button: HTMLButtonElement): CSSProperties {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  return pickerPlacement(button.getBoundingClientRect(), viewport, LIST_HEIGHT);
}

/**
 * A floating picker's list placement: `placeNow` before it opens, so its first frame (and the
 * option it focuses) is already in place; then again whenever the page scrolls or resizes.
 */
function useFloatingPlacement(isOpen: boolean, button: RefObject<HTMLButtonElement | null>) {
  const [placement, setPlacement] = useState<CSSProperties>({});
  useEffect(() => {
    if (!isOpen) return;
    const follow = () => {
      if (button.current) setPlacement(placeUnder(button.current));
    };
    window.addEventListener('resize', follow);
    document.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('resize', follow);
      document.removeEventListener('scroll', follow, true);
    };
  }, [isOpen, button]);
  const placeNow = () => {
    if (button.current) setPlacement(placeUnder(button.current));
  };
  return { placement, placeNow };
}

/** A picker without group headings. */
export function plainGroups<T extends string>(options: PickerOption<T>[]): PickerGroup<T>[] {
  return [{ heading: null, options }];
}
