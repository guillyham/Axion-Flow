// Dragging the assistant button with a mouse, a finger or the arrow keys. A press that moves less
// than a few pixels is a click (it opens the panel); a drag follows the pointer and, on release,
// snaps to the nearest window edge. The place is saved per person and redrawn on window resize.
//
// While the pointer moves, the button (and, through onDragFrame, the panel) is moved with a CSS
// transform written straight to the element, once per animation frame. React only hears about the
// drag when it starts and when it ends: re-rendering the panel and its conversation on every
// pointer move made the drag lag.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  bubblePoint,
  followPointer,
  loadBubblePlace,
  moveWithKey,
  saveBubblePlace,
  snapToNearestEdge,
  type BubblePlace,
  type Point,
  type Viewport,
} from './bubblePosition.js';
import { createFrameWriter } from './frameWriter.js';

/** Movement under this many pixels is still a click. */
const DRAG_THRESHOLD = 4;
/** Matches .assistant-bubble--dragging, so the inline transform keeps the lifted look. */
const DRAGGED_SCALE = 1.08;

function currentViewport(): Viewport {
  return { width: window.innerWidth, height: window.innerHeight };
}

function useViewport(): Viewport {
  const [viewport, setViewport] = useState(currentViewport);
  useEffect(() => {
    const update = () => setViewport(currentViewport());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return viewport;
}

/** One drawn frame of a drag: where the button is now, and where it was when the drag began. */
export type DragFrame = { point: Point; origin: Point; place: BubblePlace; viewport: Viewport };

export type BubbleDragOptions = {
  onClick: () => void;
  /** Moves whatever follows the button (the panel), once per frame. */
  onDragFrame?: (frame: DragFrame) => void;
  /** The drag ended: whatever followed the button goes back to its rendered place. */
  onDragEnd?: () => void;
};

type Press = {
  pointerId: number;
  start: Point;
  grabbedAt: Point;
  origin: Point;
  isDragging: boolean;
  lastPoint: Point | null;
};

function translate(from: Point, to: Point): string {
  return `translate(${to.x - from.x}px, ${to.y - from.y}px)`;
}

export function useBubbleDrag(userId: string, size: number, options: BubbleDragOptions) {
  const viewport = useViewport();
  const [place, setPlace] = useState<BubblePlace>(() => loadBubblePlace(userId));
  const [isDragging, setIsDragging] = useState(false);
  const bubble = useRef<HTMLButtonElement>(null);
  const press = useRef<Press | null>(null);

  // The frame writer outlives renders, so it reads the latest options and place through a ref.
  const latest = useRef({ options, place, viewport });
  useLayoutEffect(() => {
    latest.current = { options, place, viewport };
  });

  const frameWriter = useMemo(
    () =>
      createFrameWriter((frame: { point: Point; origin: Point }) => {
        const { options: current, place: currentPlace, viewport: currentViewport } = latest.current;
        bubble.current?.style.setProperty(
          'transform',
          `${translate(frame.origin, frame.point)} scale(${DRAGGED_SCALE})`,
        );
        current.onDragFrame?.({ ...frame, place: currentPlace, viewport: currentViewport });
      }),
    [],
  );
  useEffect(() => () => frameWriter.cancel(), [frameWriter]);

  const settle = useCallback(
    (next: BubblePlace) => {
      setPlace(next);
      saveBubblePlace(userId, next);
    },
    [userId],
  );

  // Hands the button back to React: the transform goes, and its left/top transition animates
  // from the dragged spot to the snapped place.
  const endDrag = () => {
    frameWriter.cancel();
    bubble.current?.style.removeProperty('transform');
    options.onDragEnd?.();
    setIsDragging(false);
  };

  const point = bubblePoint(place, viewport, size);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      grabbedAt: { x: event.clientX - point.x, y: event.clientY - point.y },
      origin: point,
      isDragging: false,
      lastPoint: null,
    };
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const moved = Math.hypot(event.clientX - current.start.x, event.clientY - current.start.y);
    if (!current.isDragging && moved < DRAG_THRESHOLD) return;
    if (!current.isDragging) {
      current.isDragging = true;
      setIsDragging(true);
    }
    const pointer = { x: event.clientX, y: event.clientY };
    current.lastPoint = followPointer(pointer, current.grabbedAt, viewport, size);
    frameWriter.push({ point: current.lastPoint, origin: current.origin });
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    press.current = null;
    if (!current.isDragging) {
      options.onClick();
      return;
    }
    if (current.lastPoint) settle(snapToNearestEdge(current.lastPoint, viewport, size));
    endDrag();
  };
  const onPointerCancel = () => {
    const wasDragging = press.current?.isDragging;
    press.current = null;
    if (wasDragging) endDrag();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = moveWithKey(place, event.key);
    if (!next) return;
    event.preventDefault();
    settle(next);
  };
  // Enter and Space still click the button; pointer clicks are handled on release above, so
  // the native click of a mouse press is ignored (detail 0 means it came from the keyboard).
  const onClickFromKeyboard = (event: { detail: number }) => {
    if (event.detail === 0) options.onClick();
  };

  return {
    bubble,
    place,
    point,
    viewport,
    isDragging,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onKeyDown,
      onClick: onClickFromKeyboard,
    },
  };
}
