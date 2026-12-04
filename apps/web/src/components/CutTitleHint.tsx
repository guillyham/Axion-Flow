// The whole title of a task whose title is cut short (owner, 2026-12-04, as Runrun.it showed it):
// a card keeps three lines at most, a Backlog row two, Eu and the done rows one with "…". Hovering
// such a title shows a hint with all of it; a title that fits shows none, so short ones stay quiet.
// The link's accessible name already holds the whole title, so the hint is for the eye only.
//
// The hint goes into the page's body, fixed to the screen beside the title and kept inside the
// window (useScreenPlacement): a card moves while dragged and a column scrolls, and either would
// carry or clip a hint drawn inside them.
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useScreenPlacement } from './useScreenPlacement.js';

/** Pixels between the title and its hint. */
const HINT_GAP = 6;

/** Whether `element` hides part of its text: more lines, or a longer line, than it shows. */
function isCutOff(element: HTMLElement | null): boolean {
  if (element === null) return false;
  const isTaller = element.scrollHeight > element.clientHeight + 1;
  const isWider = element.scrollWidth > element.clientWidth + 1;
  return isTaller || isWider;
}

/**
 * Wires a title to its hint. `clipping` finds, from the title, the element whose size cuts the
 * text (the clamped heading around a card's link, or Eu's name span inside its link). Spread
 * `hoverProps` on the title, give it `anchor`, and render `hint` anywhere.
 */
export function useCutTitleHint<Anchor extends HTMLElement>(
  title: string,
  clipping: (anchor: Anchor) => HTMLElement | null,
): {
  anchor: RefObject<Anchor | null>;
  hoverProps: { onMouseEnter: () => void; onMouseLeave: () => void };
  hint: ReactNode;
} {
  const anchor = useRef<Anchor>(null);
  // The hint is placed by what shows of the title, not by the link: a clamped link still spans
  // the lines hidden under the cut, and a hint placed by it landed far below the card.
  const shownPart = useRef<HTMLElement | null>(null);
  const [isOpen, setOpen] = useState(false);
  const bubble = useScreenPlacement<HTMLSpanElement>(isOpen, shownPart, {
    alignment: 'start',
    gap: HINT_GAP,
  });
  const showIfCut = () => {
    shownPart.current = anchor.current === null ? null : clipping(anchor.current);
    setOpen(isCutOff(shownPart.current));
  };
  const hint = isOpen
    ? createPortal(
        <span className="cut-title-hint" role="tooltip" ref={bubble.list} style={bubble.placement}>
          {/* The width limit sits on the text: the placement's own maxWidth replaces one here. */}
          <span className="cut-title-hint__text">{title}</span>
        </span>,
        document.body,
      )
    : null;
  return {
    anchor,
    hoverProps: { onMouseEnter: showIfCut, onMouseLeave: () => setOpen(false) },
    hint,
  };
}
