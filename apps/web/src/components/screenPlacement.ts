// Where a floating list (a ⋯ menu, a picker's list, a date picker, a panel) goes on the screen,
// from the button it opens from and the list's own size. Every list fixed to the screen goes
// through useScreenPlacement.ts and here, so at any window size they all behave the same way:
// - under the button when the list fits there, else over it when it fits there;
// - when it fits on neither side (a short window), on the side with more room, as tall as that
//   room and scrolling inside, never past the window's top or bottom edge;
// - lined up with the button's left or right edge, then moved sideways to stay in the window.
// The owner saw the column ⋯ menu open upwards past the top of a 450×670 window (2026-12-03):
// the old placement only checked the room below and assumed a fixed height.
// A select's list is the exception (placeListBelow): it always opens under its field, as tall as
// the room there, scrolling inside (owner rule 2026-12-08).

/** A rectangle in window coordinates, as `getBoundingClientRect()` gives it. */
export type ScreenBox = { left: number; top: number; right: number; bottom: number };

export type ListSize = { width: number; height: number };

/** Which edge of the button the list lines up with, or its middle. */
export type Alignment = 'start' | 'end' | 'center';

export type ScreenPlacement = {
  left: number;
  top: number;
  /** The most the list may be tall here; past it, it scrolls inside. */
  maxHeight: number;
  /** The most the list may be wide: the room between the area's edges. */
  maxWidth: number;
};

/** The gap kept between a list and the window's edges. */
export const WINDOW_MARGIN = 8;
/** The usual gap between a button and its list. */
export const BUTTON_GAP = 4;

/** The window, less its margin: where lists may go unless a caller narrows it. */
export function windowArea(): ScreenBox {
  return {
    left: WINDOW_MARGIN,
    top: WINDOW_MARGIN,
    right: window.innerWidth - WINDOW_MARGIN,
    bottom: window.innerHeight - WINDOW_MARGIN,
  };
}

/** Where two boxes overlap (an empty box, zero tall or wide, when they do not). */
export function overlapOf(first: ScreenBox, second: ScreenBox): ScreenBox {
  const left = Math.max(first.left, second.left);
  const top = Math.max(first.top, second.top);
  return {
    left,
    top,
    right: Math.max(left, Math.min(first.right, second.right)),
    bottom: Math.max(top, Math.min(first.bottom, second.bottom)),
  };
}

/**
 * What the window shows of the nearest box around `element` that scrolls its content (a dialog's
 * body), less the window's margin: a list kept there stays under the dialog's header. The whole
 * window when nothing around it scrolls.
 */
export function scrollingAreaAround(element: Element | null): ScreenBox {
  for (let parent = element?.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return overlapOf(parent.getBoundingClientRect(), windowArea());
    }
  }
  return windowArea();
}

/**
 * The list's top and the most it may be tall, on the side of the button with room for it. With
 * `enoughBelow`, a list that does not fit below still opens there, scrolling inside, when at
 * least that much room is left below.
 */
function placeVertically(
  button: ScreenBox,
  height: number,
  area: ScreenBox,
  gap: number,
  enoughBelow: number,
) {
  const roomBelow = area.bottom - (button.bottom + gap);
  const roomAbove = button.top - gap - area.top;
  if (height <= roomBelow || roomBelow >= enoughBelow) {
    return { top: button.bottom + gap, maxHeight: roomBelow };
  }
  // Over the button, the list may be no taller than measured, so it ends at the button. A list
  // measured at its style sheet's cap (a people list at 280 pixels) would otherwise grow past that
  // cap down over the button and off the window, out of its own scroll's reach (owner, 2026-12-04).
  if (height <= roomAbove) return { top: button.top - gap - height, maxHeight: height };
  // Fits on neither side: the roomier one, from the button to the area's edge.
  if (roomBelow >= roomAbove) {
    return { top: button.bottom + gap, maxHeight: Math.max(roomBelow, 0) };
  }
  return { top: area.top, maxHeight: Math.max(roomAbove, 0) };
}

/** Where the list's left edge goes to line up with the button as `alignment` says. */
function linedUpLeft(button: ScreenBox, width: number, alignment: Alignment): number {
  if (alignment === 'start') return button.left;
  if (alignment === 'end') return button.right - width;
  return (button.left + button.right) / 2 - width / 2;
}

/** The list's left edge: lined up with the button, then kept between the area's edges. */
function placeHorizontally(
  button: ScreenBox,
  width: number,
  area: ScreenBox,
  alignment: Alignment,
): number {
  const lined = linedUpLeft(button, width, alignment);
  const mostLeft = area.right - width;
  return Math.max(area.left, Math.min(lined, mostLeft));
}

/**
 * Where a list of `size` opening from `button` goes inside `area` (see the module comment), `gap`
 * pixels from the button; `enoughBelow` as `placeVertically` takes it.
 */
export function placeList(
  button: ScreenBox,
  size: ListSize,
  alignment: Alignment,
  area: ScreenBox = windowArea(),
  gap = BUTTON_GAP,
  enoughBelow = Infinity,
): ScreenPlacement {
  const maxWidth = Math.max(area.right - area.left, 0);
  const width = Math.min(size.width, maxWidth);
  const { top, maxHeight } = placeVertically(button, size.height, area, gap, enoughBelow);
  const left = placeHorizontally(button, width, area, alignment);
  return { left, top, maxHeight, maxWidth };
}

/**
 * The list's own size: as its style sheet lets it be, without the room limits an earlier
 * placement set on it, so a list that grew or shrank is measured as it is now and a list whose
 * style sheet caps it (a notifications panel at 70% of the window) keeps that cap. Lifting the
 * limits for a moment resets how far the list is scrolled, so that is put back too: a person
 * scrolling a long menu must not be sent back to its top.
 */
export function naturalSize(list: HTMLElement): ListSize {
  const { maxHeight, maxWidth } = list.style;
  const { scrollTop, scrollLeft } = list;
  list.style.maxHeight = '';
  list.style.maxWidth = '';
  const size = { width: list.offsetWidth, height: list.offsetHeight };
  list.style.maxHeight = maxHeight;
  list.style.maxWidth = maxWidth;
  list.scrollTop = scrollTop;
  list.scrollLeft = scrollLeft;
  return size;
}

/**
 * Room for a select's search box and a few options. A field with less room below is scrolled up
 * before its list opens there (useScreenPlacement).
 */
export const ROOM_WANTED_BELOW = 240;

/** The room between the field and the bottom of the area, less the gap. */
export function roomBelow(button: ScreenBox, area: ScreenBox, gap = BUTTON_GAP): number {
  return area.bottom - (button.bottom + gap);
}

/**
 * Where a select's list of `size` goes: always under its field, never over it, as tall as the
 * room there (owner rule 2026-12-08). Sideways it lines up and stays in the area as placeList's.
 */
export function placeListBelow(
  button: ScreenBox,
  size: ListSize,
  alignment: Alignment,
  area: ScreenBox = windowArea(),
  gap = BUTTON_GAP,
): ScreenPlacement {
  const maxWidth = Math.max(area.right - area.left, 0);
  const width = Math.min(size.width, maxWidth);
  const left = placeHorizontally(button, width, area, alignment);
  return {
    left,
    top: button.bottom + gap,
    maxHeight: Math.max(roomBelow(button, area, gap), 0),
    maxWidth,
  };
}
