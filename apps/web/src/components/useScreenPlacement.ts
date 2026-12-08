// Keeps a floating list (a ⋯ menu, a picker's list, the notifications panel, a date picker) fixed
// to the screen beside the button it opens from, inside the window at any window size
// (screenPlacement.ts says where). The list takes `list` as its ref and `placement` as its style.
//
// It follows the button when a column or a modal scrolls or the window resizes (closing it instead
// would pull an item away from under the pointer), and when the page moves the button without a
// scroll: ticking a filter adds its chip above the field and pushes the field down, and the list
// must stay under it, not where the field was. Fixed to the screen, because the Backlog row, the
// scrolling columns and every modal clip what overflows them.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import {
  BUTTON_GAP,
  naturalSize,
  placeList,
  placeListBelow,
  roomBelow,
  ROOM_WANTED_BELOW,
  windowArea,
  type Alignment,
  type ScreenBox,
} from './screenPlacement.js';

/**
 * Before its first placement the list is measured where nobody sees it. Transparent, not hidden:
 * a hidden list could not take the focus its first item asks for on opening (`autoFocus`), which
 * happens before this hook places it.
 */
const UNPLACED: CSSProperties = { position: 'fixed', top: 0, left: 0, opacity: 0 };

export type ScreenPlacementOptions = {
  /** Which edge of the button the list lines up with; its right edge unless told otherwise. */
  alignment?: Alignment;
  /** Where the list may go: the window, less its margin, unless a caller narrows it. */
  area?: () => ScreenBox;
  /** Pixels between the button and the list (4 unless told otherwise). */
  gap?: number;
  /** The list takes the button's width (a stage list under its whole stepper). */
  matchWidth?: boolean;
  /** Opens below, scrolling inside, whenever this many pixels are left there (screenPlacement). */
  enoughBelow?: number;
  /** Always opens below the button, never over it: a select's list (placeListBelow). */
  belowOnly?: boolean;
};

type Placing = Required<Omit<ScreenPlacementOptions, 'area'>> & { area: ScreenBox };

/** Over the page's own layers (the top bar's search, a column's header) wherever it opens. */
const LIST_LAYER = 40;

function placementBeside(button: HTMLElement, list: HTMLElement, placing: Placing): CSSProperties {
  const anchor = button.getBoundingClientRect();
  const width = placing.matchWidth ? anchor.width : undefined;
  if (width !== undefined) list.style.width = `${width}px`;
  const size = naturalSize(list);
  const spot = placing.belowOnly
    ? placeListBelow(anchor, size, placing.alignment, placing.area, placing.gap)
    : placeList(anchor, size, placing.alignment, placing.area, placing.gap, placing.enoughBelow);
  return {
    position: 'fixed',
    zIndex: LIST_LAYER,
    top: spot.top,
    left: spot.left,
    right: 'auto',
    bottom: 'auto',
    width,
    maxHeight: spot.maxHeight,
    maxWidth: spot.maxWidth,
    overflowY: 'auto',
    transform: 'none',
  };
}

/** Whether two placements put the list in the same spot (so placing it again changes nothing). */
function samePlacement(a: CSSProperties, b: CSSProperties): boolean {
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.maxHeight === b.maxHeight &&
    a.maxWidth === b.maxWidth &&
    a.width === b.width &&
    a.opacity === b.opacity
  );
}

export function useScreenPlacement<ListElement extends HTMLElement = HTMLDivElement>(
  isOpen: boolean,
  button: RefObject<HTMLElement | null>,
  {
    alignment = 'end',
    area = windowArea,
    gap = BUTTON_GAP,
    matchWidth = false,
    enoughBelow = Infinity,
    belowOnly = false,
  }: ScreenPlacementOptions = {},
) {
  const list = useRef<ListElement>(null);
  const [placement, setPlacement] = useState<CSSProperties>(UNPLACED);
  // The latest area, read when placing, without running the effects again on every render.
  const areaRef = useRef(area);
  areaRef.current = area;

  // A list that only opens below needs room there: a button too near the bottom of its area is
  // first scrolled to the middle of what scrolls around it (owner rule 2026-12-08). Before the
  // placement below, which then measures the button where it ended up.
  useLayoutEffect(() => {
    if (!isOpen || !belowOnly || !button.current) return;
    const room = roomBelow(button.current.getBoundingClientRect(), areaRef.current(), gap);
    if (room < ROOM_WANTED_BELOW) button.current.scrollIntoView({ block: 'center' });
  }, [isOpen, belowOnly, button, gap]);

  useEffect(() => {
    if (!isOpen) return;
    const follow = (event: Event) => {
      if (!button.current || !list.current) return;
      // The list scrolling its own items leaves the button where it was.
      if (event.target instanceof Node && list.current.contains(event.target)) return;
      const placing = {
        alignment,
        gap,
        matchWidth,
        enoughBelow,
        belowOnly,
        area: areaRef.current(),
      };
      setPlacement(placementBeside(button.current, list.current, placing));
    };
    window.addEventListener('resize', follow);
    document.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('resize', follow);
      document.removeEventListener('scroll', follow, true);
    };
  }, [isOpen, button, alignment, gap, matchWidth, enoughBelow, belowOnly]);

  // After every render, before the browser paints: an open list goes beside its button again if
  // the button moved or the list changed size (its first render only measures it, unseen); a
  // closed one is hidden again, so its next opening is measured before it shows.
  useLayoutEffect(() => {
    if (!isOpen || !button.current || !list.current) {
      setPlacement((current) => (current === UNPLACED ? current : UNPLACED));
      return;
    }
    const placing = {
      alignment,
      gap,
      matchWidth,
      enoughBelow,
      belowOnly,
      area: areaRef.current(),
    };
    const next = placementBeside(button.current, list.current, placing);
    setPlacement((current) => (samePlacement(current, next) ? current : next));
  });

  return { list, placement };
}
