// What starts a drag on the board (spec §27), now that a click anywhere on a card opens its task
// (cardClick.ts, owner request 2026-12-09):
// - a mouse or a pen drags once it has moved a few pixels, so a plain click, even a slightly shaky
//   one, stays a click;
// - a finger drags after a short press and hold, so a swipe still scrolls the board and a tap
//   opens the card;
// - the keyboard picks a card up from its handle (useSortableTask.ts).
// dnd-kit swallows the click that ends a drag, so a drag never also opens the task.
import {
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type PointerSensorOptions,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import type { PointerEvent } from 'react';

/** How far a mouse or pen moves, in pixels, before a press becomes a drag. */
const POINTER_DRAG_DISTANCE = 8;
/** How long a finger holds still, in milliseconds, before a press becomes a drag. */
const TOUCH_HOLD_DELAY = 250;
/** How far a finger may wander during that hold before the press counts as a scroll. */
const TOUCH_HOLD_TOLERANCE = 8;

/**
 * dnd-kit's pointer sensor for a mouse or a pen only. Pointer events also come from fingers, and
 * the pointer sensor would take those on distance alone, fighting the board's own scrolling.
 */
export class MouseOrPenSensor extends PointerSensor {
  static override activators = PointerSensor.activators.map((activator) => ({
    ...activator,
    handler: (event: PointerEvent, options: PointerSensorOptions) =>
      event.nativeEvent.pointerType !== 'touch' && activator.handler(event, options),
  }));
}

export function useBoardSensors() {
  return useSensors(
    useSensor(MouseOrPenSensor, { activationConstraint: { distance: POINTER_DRAG_DISTANCE } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: TOUCH_HOLD_DELAY, tolerance: TOUCH_HOLD_TOLERANCE },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}
