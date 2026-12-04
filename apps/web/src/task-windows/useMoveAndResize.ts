// Moving a mini task window by its title bar and resizing it from its edges and corners, with a
// mouse or a finger. While the pointer is down the window follows it (a live rect drawn here);
// on release the rect is handed back to be stored. The window is placed with left/top, never a
// CSS transform: a transform would make every fixed-position menu and picker inside the task
// screen measure from the window instead of the browser window, and open in the wrong place.
import { useRef, useState, type PointerEvent } from 'react';
import {
  keepInside,
  resizeFrom,
  type ResizeEdge,
  type Viewport,
  type WindowRect,
} from './miniWindows.js';

type Gesture = {
  pointerId: number;
  kind: 'move' | ResizeEdge;
  startX: number;
  startY: number;
  startRect: WindowRect;
};

type PointerHandlers = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
};

export function useMoveAndResize(
  storedRect: WindowRect,
  viewport: Viewport,
  onPlace: (rect: WindowRect) => void,
) {
  const [liveRect, setLiveRect] = useState<WindowRect | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const latestRect = useRef<WindowRect | null>(null);

  const follow = (next: WindowRect) => {
    latestRect.current = next;
    setLiveRect(next);
  };

  const stop = () => {
    gesture.current = null;
    latestRect.current = null;
    setLiveRect(null);
  };

  const handlersFor = (kind: Gesture['kind']): PointerHandlers => ({
    onPointerDown: (event) => {
      if (event.button !== 0) return;
      // The bar's own buttons and links are clicked, not dragged.
      const target = event.target as Element;
      if (kind === 'move' && target.closest('button, a')) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      gesture.current = {
        pointerId: event.pointerId,
        kind,
        startX: event.clientX,
        startY: event.clientY,
        startRect: {
          x: storedRect.x,
          y: storedRect.y,
          width: storedRect.width,
          height: storedRect.height,
        },
      };
    },
    onPointerMove: (event) => {
      const current = gesture.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const deltaX = event.clientX - current.startX;
      const deltaY = event.clientY - current.startY;
      if (current.kind === 'move') {
        const moved = {
          ...current.startRect,
          x: current.startRect.x + deltaX,
          y: current.startRect.y + deltaY,
        };
        follow(keepInside(moved, viewport));
        return;
      }
      follow(resizeFrom(current.startRect, current.kind, deltaX, deltaY, viewport));
    },
    onPointerUp: (event) => {
      const current = gesture.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (latestRect.current) onPlace(latestRect.current);
      stop();
    },
    onPointerCancel: stop,
  });

  return {
    rect: liveRect ?? storedRect,
    isMoving: liveRect !== null,
    moveHandlers: handlersFor('move'),
    resizeHandlers: handlersFor,
  };
}
