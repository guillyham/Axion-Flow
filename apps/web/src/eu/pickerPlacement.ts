// Where a ListPicker's list goes when it sits in a scrolling area (the Equipe and Etapa lists in
// Ajustar horas): fixed to the screen, so the scrolling task list around it cannot cut it off, left
// edges lined up with the button, under it when there is room and over it when there is not.
import type { CSSProperties } from 'react';

/** The gap between the button and its list, in pixels. */
const GAP = 4;

type ButtonBox = { top: number; bottom: number; left: number; width: number };
type Viewport = { width: number; height: number };

/** `height`: the room the list needs below the button before it opens above instead. */
export function pickerPlacement(
  button: ButtonBox,
  viewport: Viewport,
  height: number,
): CSSProperties {
  const base = { position: 'fixed' as const, left: button.left, minWidth: button.width };
  if (button.bottom + GAP + height > viewport.height) {
    return { ...base, top: 'auto', bottom: viewport.height - button.top + GAP };
  }
  return { ...base, top: button.bottom + GAP };
}
