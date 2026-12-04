// Where mini task windows go and which one is in front (design:
// docs/superpowers/specs/2026-12-03-mini-task-windows-design.md). Pure functions over the list of
// open windows, so the provider only stores the result. The list's order is the stacking order:
// the last window is in front, the first is the one used least recently (closed first past the cap).

export type WindowRect = { x: number; y: number; width: number; height: number };
export type MiniWindow = WindowRect & { number: number };
export type Viewport = { width: number; height: number };

export const MAX_WINDOWS = 5;
export const DEFAULT_SIZE = { width: 480, height: 560 };
export const MIN_SIZE = { width: 360, height: 280 };
/** Each new window opens this far down and left of the one in front. */
export const CASCADE_STEP = 32;
/** One arrow key press moves or resizes a window this much. */
export const KEY_STEP = 16;
/** Space kept between a window and the browser window's edges. */
export const EDGE_GAP = 16;
/** Narrower than this, mini windows are not shown (they come back on a wider screen). */
export const NARROW_WIDTH = 768;

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/** One axis of `keepInside`: the size fits the room (but never below the minimum), then the start. */
function fitAxis(start: number, size: number, room: number, minimum: number) {
  const fittedSize = clamp(size, minimum, room - 2 * EDGE_GAP);
  const fittedStart = clamp(start, EDGE_GAP, room - fittedSize - EDGE_GAP);
  return { start: fittedStart, size: fittedSize };
}

/** The rect made small enough to fit and moved so all of it is inside the browser window. */
export function keepInside(rect: WindowRect, viewport: Viewport): WindowRect {
  const horizontal = fitAxis(rect.x, rect.width, viewport.width, MIN_SIZE.width);
  const vertical = fitAxis(rect.y, rect.height, viewport.height, MIN_SIZE.height);
  return { x: horizontal.start, y: vertical.start, width: horizontal.size, height: vertical.size };
}

export function fitWindows(windows: MiniWindow[], viewport: Viewport): MiniWindow[] {
  return windows.map((window) => ({ ...window, ...keepInside(window, viewport) }));
}

/**
 * The first window's place: at the right, high enough that the next four can each open 32px
 * lower before reaching the bottom edge.
 */
function firstPlacement(viewport: Viewport): WindowRect {
  const cascadeRoom = (MAX_WINDOWS - 1) * CASCADE_STEP;
  const rect = {
    x: viewport.width - DEFAULT_SIZE.width - EDGE_GAP,
    y: viewport.height - DEFAULT_SIZE.height - EDGE_GAP - cascadeRoom,
    ...DEFAULT_SIZE,
  };
  return keepInside(rect, viewport);
}

/**
 * Where a new window opens: 32px down and left of the front one, so the title bars of the ones
 * behind stay visible to grab; back to the first place when it would reach an edge.
 */
export function nextPlacement(windows: MiniWindow[], viewport: Viewport): WindowRect {
  const front = windows.at(-1);
  if (!front) return firstPlacement(viewport);
  const rect = { x: front.x - CASCADE_STEP, y: front.y + CASCADE_STEP, ...DEFAULT_SIZE };
  const bottomLimit = viewport.height - EDGE_GAP;
  if (rect.x < EDGE_GAP || rect.y + rect.height > bottomLimit) return firstPlacement(viewport);
  return rect;
}

function find(windows: MiniWindow[], number: number): MiniWindow | undefined {
  return windows.find((window) => window.number === number);
}

/** Moves the window to the end of the list: the front. */
function toFront(windows: MiniWindow[], number: number): MiniWindow[] {
  const window = find(windows, number);
  if (!window) return windows;
  return [...closeMiniWindow(windows, number), window];
}

/** Opens a task's mini window; a task that has one already gets it back, in front. */
export function openMiniWindow(
  windows: MiniWindow[],
  number: number,
  viewport: Viewport,
): MiniWindow[] {
  if (find(windows, number)) return raiseMiniWindow(windows, number);
  const opened = [...windows, { number, ...nextPlacement(windows, viewport) }];
  return opened.slice(Math.max(0, opened.length - MAX_WINDOWS));
}

export function raiseMiniWindow(windows: MiniWindow[], number: number): MiniWindow[] {
  if (windows.at(-1)?.number === number) return windows;
  return toFront(windows, number);
}

export function closeMiniWindow(windows: MiniWindow[], number: number): MiniWindow[] {
  return windows.filter((window) => window.number !== number);
}

/** After a drag or resize: the window takes the new rect, kept inside the browser window. */
export function placeMiniWindow(
  windows: MiniWindow[],
  number: number,
  rect: WindowRect,
  viewport: Viewport,
): MiniWindow[] {
  return windows.map((window) =>
    window.number === number ? { ...window, ...keepInside(rect, viewport) } : window,
  );
}

const KEY_DIRECTIONS: Record<string, { across: number; down: number }> = {
  ArrowLeft: { across: -1, down: 0 },
  ArrowRight: { across: 1, down: 0 },
  ArrowUp: { across: 0, down: -1 },
  ArrowDown: { across: 0, down: 1 },
};

/** Arrow keys on a window's title bar: move it, or with `isResize` (Shift) change its size. */
export function moveWithKeys(
  rect: WindowRect,
  key: string,
  isResize: boolean,
  viewport: Viewport,
): WindowRect | null {
  const direction = KEY_DIRECTIONS[key];
  if (!direction) return null;
  const across = direction.across * KEY_STEP;
  const down = direction.down * KEY_STEP;
  const moved = isResize
    ? { ...rect, width: rect.width + across, height: rect.height + down }
    : { ...rect, x: rect.x + across, y: rect.y + down };
  return keepInside(moved, viewport);
}

/** The side or corner a window is being resized from (compass points: n is the top). */
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * One axis of a resize: the dragged side moves by `delta`, the other side stays. The dragged side
 * stops at the minimum size and at the gap from the browser window's edge.
 */
function resizeAxis(
  start: number,
  size: number,
  delta: number,
  side: 'start' | 'end' | null,
  room: number,
  minimum: number,
) {
  const end = start + size;
  if (side === 'start') {
    const newStart = clamp(start + delta, EDGE_GAP, end - minimum);
    return { start: newStart, size: end - newStart };
  }
  if (side === 'end') {
    const newEnd = clamp(end + delta, start + minimum, room - EDGE_GAP);
    return { start, size: newEnd - start };
  }
  return { start, size };
}

/** Which side of one axis the edge drags: `w`/`n` its start, `e`/`s` its end, or neither. */
function draggedSide(edge: ResizeEdge, startLetter: string, endLetter: string) {
  if (edge.includes(startLetter)) return 'start';
  if (edge.includes(endLetter)) return 'end';
  return null;
}

/** The window's rect after its `edge` was dragged by (`deltaX`, `deltaY`) from `start`. */
export function resizeFrom(
  start: WindowRect,
  edge: ResizeEdge,
  deltaX: number,
  deltaY: number,
  viewport: Viewport,
): WindowRect {
  const horizontalSide = draggedSide(edge, 'w', 'e');
  const verticalSide = draggedSide(edge, 'n', 's');
  const horizontal = resizeAxis(
    start.x,
    start.width,
    deltaX,
    horizontalSide,
    viewport.width,
    MIN_SIZE.width,
  );
  const vertical = resizeAxis(
    start.y,
    start.height,
    deltaY,
    verticalSide,
    viewport.height,
    MIN_SIZE.height,
  );
  return { x: horizontal.start, y: vertical.start, width: horizontal.size, height: vertical.size };
}
