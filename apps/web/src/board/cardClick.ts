// Which clicks and keys on a board card open its task (owner request 2026-12-09: "click anywhere on
// the card"). A plain click anywhere on the card does, except on the card's own controls, which
// keep doing their own thing: the ⋯ menu, the type and tag chips, the checkbox, the hover buttons,
// the title link (it opens the task itself) and any dialog one of them opened. A drag never gets
// here: dnd-kit swallows the click that ends one (useBoardDrag.ts).

/** The card's own controls: a click on one of them, or inside one, is theirs. */
const CARD_CONTROLS =
  'a, button, input, label, select, textarea, dialog, [role="menu"], [role="dialog"]';

/** The parts of a mouse click on the card that decide whether it opens the task. */
type CardMouseEvent = {
  target: EventTarget | null;
  currentTarget: EventTarget;
  button: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
};

type CardKey = { key: string; target: EventTarget | null; currentTarget: EventTarget };

/** Whether a click on the card opens its task. */
export function isCardOpeningClick(click: CardMouseEvent): boolean {
  // Ctrl/⌘/Shift-click and the middle button belong to the title link (a new browser tab).
  if (click.button !== 0) return false;
  if (click.ctrlKey || click.metaKey || click.shiftKey || click.altKey) return false;
  const card = click.currentTarget as Element;
  const target = click.target as Element | null;
  // React bubbles clicks from portals (a dialog opened from the ⋯ menu) through the card too.
  if (target === null || !card.contains(target)) return false;
  const control = target.closest(CARD_CONTROLS);
  return control === null || !card.contains(control);
}

/** Whether a key pressed on the focused card opens its task: Enter, on the card itself. */
export function isCardOpeningKey(press: CardKey): boolean {
  return press.key === 'Enter' && press.target === press.currentTarget;
}
