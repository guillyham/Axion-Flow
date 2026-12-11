// Room for a select's list, which only ever opens below its field (owner rule 2026-12-08). A field
// with too little room there is scrolled to the middle of what scrolls around it. That is not
// enough for the last field of a panel, which has nothing under it to scroll to: "Adicionar tarefa
// encadeada" at the end of a task opened a list a few pixels tall (owner report, 2026-12-11). The
// panel then gets empty space at its end for as long as the list is open.
import { BUTTON_GAP, roomBelow, ROOM_WANTED_BELOW, type ScreenBox } from './screenPlacement.js';

/** The nearest box around `element` that scrolls its content; the page itself when none does. */
function scrollingBoxAround(element: HTMLElement): HTMLElement {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') return parent;
  }
  return document.body;
}

/** The height left empty between a box's content and its end: space it already has to spare. */
function emptySpaceAtEnd(box: HTMLElement, paddingBottom: number): number {
  const contentEnds = [...box.children].map((child) => child.getBoundingClientRect().bottom);
  const boxEnd = box.getBoundingClientRect().bottom - paddingBottom;
  return Math.max(boxEnd - Math.max(...contentEnds), 0);
}

/**
 * Brings `field` to where its list has room below, inside `area()`. Returns what puts the panel
 * back as it was, for when the list closes.
 */
export function makeRoomBelow(
  field: HTMLElement,
  area: () => ScreenBox,
  gap = BUTTON_GAP,
): () => void {
  const missingRoom = () =>
    ROOM_WANTED_BELOW - roomBelow(field.getBoundingClientRect(), area(), gap);
  const nothingToUndo = () => undefined;

  if (missingRoom() <= 0) return nothingToUndo;
  field.scrollIntoView({ block: 'center' });
  const stillMissing = missingRoom();
  if (stillMissing <= 0) return nothingToUndo;

  const box = scrollingBoxAround(field);
  const ownPadding = box.style.paddingBottom;
  const padding = Number.parseFloat(getComputedStyle(box).paddingBottom) || 0;
  const added = stillMissing + emptySpaceAtEnd(box, padding);
  box.style.paddingBottom = `${padding + added}px`;
  field.scrollIntoView({ block: 'center' });
  return () => {
    box.style.paddingBottom = ownPadding;
  };
}
