// The pieces every small action menu of the board shares (the card ⋯, the column ⋯, the selection
// bar's Alocados and Datas): a button that opens a list of menu items fixed to the screen beside
// it, arrow keys between the items (ARIA menu pattern), Esc and a click outside to close.
import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { usePopover } from '../task/usePopover.js';
import { useScreenPlacement, type ScreenPlacementOptions } from './useScreenPlacement.js';

/**
 * A button's menu, fixed to the screen beside it and kept inside the window
 * (useScreenPlacement.ts). The list element takes `list` as its ref and `placement` as its style.
 */
export function useFixedMenu(options: ScreenPlacementOptions = {}) {
  const menu = usePopover();
  const menuId = useId();
  const { list, placement } = useScreenPlacement(menu.open, menu.button, options);

  const toggle = () => menu.setOpen(!menu.open);
  /** Closes the menu, then runs the item's action. */
  const choose = (action: () => void) => {
    menu.setOpen(false);
    action();
  };

  return { ...menu, menuId, list, placement, toggle, choose };
}

export function MenuItem({
  autoFocus = false,
  disabled = false,
  unavailable = false,
  danger = false,
  onSelect,
  children,
}: {
  autoFocus?: boolean;
  disabled?: boolean;
  /**
   * As `disabled`, but it takes the focus, so the keyboard reaches it and its reason is read out.
   * For an entry that may be the only one of its menu.
   */
  unavailable?: boolean;
  danger?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={danger ? 'menu__item menu__item--danger' : 'menu__item'}
      autoFocus={autoFocus}
      disabled={disabled}
      aria-disabled={unavailable || undefined}
      onClick={unavailable ? undefined : onSelect}
    >
      {children}
    </button>
  );
}

/**
 * Up and down arrows walk the menu's enabled items, wrapping at the ends (ARIA menu pattern).
 * Plain, checkbox and radio items alike (the filter sidebar's lists use the last two).
 */
export function moveFocusWithArrows(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)'),
  ];
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  items[(current + step + items.length) % items.length]?.focus();
}
