// What starts a drag on the board (spec §27), now that a click anywhere on a card opens its task
// (cardClick.ts, owner request 2026-12-09):
// - a mouse or a pen drags once it has moved a few pixels, so a plain click, even a slightly shaky
//   one, stays a click;
// - a finger drags after a short press and hold, so a swipe still scrolls the board and a tap
//   opens the card;
// - the keyboard picks a card up from its handle (useSortableTask.ts).
// A press in a dialog the card opened (Criar a partir desta, Compartilhar, Apagar) drags nothing:
// React hands the card those presses too, so selecting text there used to move the card, and
// dropping it closed the dialog (bug 2026-12-16).
// dnd-kit swallows the click that ends a drag, so a drag never also opens the task.
import {
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type PointerSensorOptions,
  type TouchSensorOptions,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import type { PointerEvent, SyntheticEvent, TouchEvent } from 'react';

/** How far a mouse or pen moves, in pixels, before a press becomes a drag. */
const POINTER_DRAG_DISTANCE = 8;
/** How long a finger holds still, in milliseconds, before a press becomes a drag. */
const TOUCH_HOLD_DELAY = 250;
/** How far a finger may wander during that hold before the press counts as a scroll. */
const TOUCH_HOLD_TOLERANCE = 8;

/**
 * Whether the press is on the card or column itself, not in a dialog opened from it or in a list
 * such a dialog draws elsewhere on the page.
 */
function isOnTheDraggableItself({ target, currentTarget }: SyntheticEvent): boolean {
  const pressed = target as Element;
  if (!currentTarget.contains(pressed)) return false;
  return pressed.closest('dialog') === currentTarget.closest('dialog');
}

/**
 * dnd-kit's pointer sensor for a mouse or a pen only. Pointer events also come from fingers, and
 * the pointer sensor would take those on distance alone, fighting the board's own scrolling.
 */
export class MouseOrPenSensor extends PointerSensor {
  static override activators = PointerSensor.activators.map((activator) => ({
    ...activator,
    handler: (event: PointerEvent, options: PointerSensorOptions) =>
      event.nativeEvent.pointerType !== 'touch' &&
      isOnTheDraggableItself(event) &&
      activator.handler(event, options),
  }));
}

/** dnd-kit's touch sensor, for presses on the card itself. */
export class FingerSensor extends TouchSensor {
  static override activators = TouchSensor.activators.map((activator) => ({
    ...activator,
    handler: (event: TouchEvent, options: TouchSensorOptions) =>
      isOnTheDraggableItself(event) && activator.handler(event, options),
  }));
}

export function useBoardSensors() {
  return useSensors(
    useSensor(MouseOrPenSensor, { activationConstraint: { distance: POINTER_DRAG_DISTANCE } }),
    useSensor(FingerSensor, {
      activationConstraint: { delay: TOUCH_HOLD_DELAY, tolerance: TOUCH_HOLD_TOLERANCE },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}
