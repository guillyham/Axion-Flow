// A click on the dimmed area around a modal ("Fechar janelas ao clicar fora", owner request
// 2026-12-11). It counts only when the main button goes down and up there: selecting text inside
// and letting go outside is no such click, and neither is a right click or a scroll.
import { hasOpenPopup } from './openPopups.js';

type ScreenPoint = { clientX: number; clientY: number };

function isInside(box: HTMLElement, { clientX, clientY }: ScreenPoint): boolean {
  const { left, top, right, bottom } = box.getBoundingClientRect();
  return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
}

/**
 * Calls `onOutsideClick` for each click on the dimmed area around `box`. The browser aims those
 * clicks at `modal` itself: a <dialog> for its backdrop (there the two are the same element), or
 * the dimmed layer `box` sits in. A list or picker drawn outside the box is an element of its own,
 * and so is a modal stacked on this one, so clicks on them never count here.
 * Returns the function that stops listening.
 */
export function listenForOutsideClicks(
  modal: HTMLElement,
  box: HTMLElement,
  onOutsideClick: () => void,
): () => void {
  let pressedOutside = false;
  const isOnDimmedArea = (event: MouseEvent) =>
    event.target === modal && event.button === 0 && !isInside(box, event);

  // `pointerdown` comes before the `mousedown` that closes an open list, so the list still counts.
  const onPress = (event: PointerEvent) => {
    pressedOutside = isOnDimmedArea(event) && !hasOpenPopup(modal);
  };
  const onClick = (event: MouseEvent) => {
    const startedOutside = pressedOutside;
    pressedOutside = false;
    if (startedOutside && isOnDimmedArea(event)) onOutsideClick();
  };

  modal.addEventListener('pointerdown', onPress);
  modal.addEventListener('click', onClick);
  return () => {
    modal.removeEventListener('pointerdown', onPress);
    modal.removeEventListener('click', onClick);
  };
}
