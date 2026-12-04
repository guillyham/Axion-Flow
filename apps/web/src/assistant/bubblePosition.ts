// Where the floating assistant button sits. A place is an edge of the window and a share of the
// way along it, not pixels, so the button stays on its edge and on screen when the window is
// resized. Each person's place is kept in localStorage under their own id.

export type Edge = 'left' | 'right' | 'top' | 'bottom';
export type BubblePlace = { edge: Edge; along: number };
export type Point = { x: number; y: number };
export type Viewport = { width: number; height: number };

/** Space between the button and the window edge. */
export const EDGE_GAP = 16;
/**
 * The open bubble is the bare mark at the size of the top-bar icon button it docks into (32 px,
 * styles/topbar.css), not a disc around it: a 56 px disc read as too big (owner, 2026-12-03).
 */
export const BUBBLE_SIZE = 32;
/** One arrow key press moves the button this share of the edge. */
const KEY_STEP = 0.05;
export const DEFAULT_BUBBLE_PLACE: BubblePlace = { edge: 'right', along: 1 };
const EDGES: Edge[] = ['left', 'right', 'top', 'bottom'];

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

function roundShare(value: number): number {
  return Math.round(clamp(value, 0, 1) * 1000) / 1000;
}

/** The range the button's corner can take on one axis: from the gap to the far side's gap. */
function axisRange(length: number, size: number): { low: number; high: number } {
  const high = Math.max(0, length - size - EDGE_GAP);
  return { low: Math.min(EDGE_GAP, high), high };
}

function pointAlong(share: number, range: { low: number; high: number }): number {
  return range.low + (range.high - range.low) * share;
}

function shareAlong(position: number, range: { low: number; high: number }): number {
  if (range.high <= range.low) return 0;
  return roundShare((position - range.low) / (range.high - range.low));
}

/** The button's top-left corner for a place, kept inside the window. */
export function bubblePoint(place: BubblePlace, viewport: Viewport, size: number): Point {
  const xRange = axisRange(viewport.width, size);
  const yRange = axisRange(viewport.height, size);
  if (place.edge === 'left') return { x: xRange.low, y: pointAlong(place.along, yRange) };
  if (place.edge === 'right') return { x: xRange.high, y: pointAlong(place.along, yRange) };
  if (place.edge === 'top') return { x: pointAlong(place.along, xRange), y: yRange.low };
  return { x: pointAlong(place.along, xRange), y: yRange.high };
}

/** Where a dragged button lands: the edge its centre is closest to, at the same height or width. */
/**
 * Where a dragged button is drawn: under the pointer, at the spot it was grabbed by, and always
 * wholly inside the window.
 */
export function followPointer(
  pointer: Point,
  grabbedAt: Point,
  viewport: Viewport,
  size: number,
): Point {
  return {
    x: clamp(pointer.x - grabbedAt.x, 0, viewport.width - size),
    y: clamp(pointer.y - grabbedAt.y, 0, viewport.height - size),
  };
}

export function snapToNearestEdge(point: Point, viewport: Viewport, size: number): BubblePlace {
  const centreX = point.x + size / 2;
  const centreY = point.y + size / 2;
  const distances: Record<Edge, number> = {
    left: centreX,
    right: viewport.width - centreX,
    top: centreY,
    bottom: viewport.height - centreY,
  };
  const edge = EDGES.reduce((best, next) => (distances[next] < distances[best] ? next : best));
  const isSide = edge === 'left' || edge === 'right';
  const along = isSide
    ? shareAlong(point.y, axisRange(viewport.height, size))
    : shareAlong(point.x, axisRange(viewport.width, size));
  return { edge, along };
}

/**
 * Keyboard moving: the arrows along the current edge move the button along it; the arrows across
 * it jump to the opposite or the named edge, keeping the same share of the way.
 */
export function moveWithKey(place: BubblePlace, key: string): BubblePlace | null {
  const isSide = place.edge === 'left' || place.edge === 'right';
  const backward = isSide ? 'ArrowUp' : 'ArrowLeft';
  const forward = isSide ? 'ArrowDown' : 'ArrowRight';
  if (key === backward) return { ...place, along: roundShare(place.along - KEY_STEP) };
  if (key === forward) return { ...place, along: roundShare(place.along + KEY_STEP) };
  const jumps: Record<string, Edge> = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'top',
    ArrowDown: 'bottom',
  };
  const edge = jumps[key];
  return edge ? { ...place, edge } : null;
}

function storageKey(userId: string): string {
  return `rr.assistant.place.${userId}`;
}

function isBubblePlace(value: unknown): value is BubblePlace {
  if (typeof value !== 'object' || value === null) return false;
  const { edge, along } = value as Record<string, unknown>;
  return EDGES.includes(edge as Edge) && typeof along === 'number' && along >= 0 && along <= 1;
}

export function loadBubblePlace(userId: string): BubblePlace {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey(userId)) ?? 'null');
    return isBubblePlace(stored) ? stored : DEFAULT_BUBBLE_PLACE;
  } catch {
    return DEFAULT_BUBBLE_PLACE;
  }
}

export function saveBubblePlace(userId: string, place: BubblePlace): void {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(place));
  } catch {
    // Private windows may refuse storage; the button then starts at its default place next time.
  }
}

export type PanelPlacement = { left: number; top: number; width: number; height: number };
const PANEL_WIDTH = 440;
const PANEL_HEIGHT = 640;
/** Narrower than this beside the button, the panel opens above or below it instead. */
const PANEL_MIN_WIDTH = 320;
const PANEL_SPACING = 8;

/**
 * Where the chat panel opens: beside a button on a side edge, above or below one on the top or
 * bottom edge (or when there is no room beside it), always inside the window.
 */
export function panelPlacement(
  place: BubblePlace,
  point: Point,
  size: number,
  viewport: Viewport,
): PanelPlacement {
  const besideWidth = Math.min(PANEL_WIDTH, viewport.width - size - 2 * EDGE_GAP - PANEL_SPACING);
  const isSide = place.edge === 'left' || place.edge === 'right';
  if (isSide && besideWidth >= PANEL_MIN_WIDTH) {
    const height = Math.min(PANEL_HEIGHT, viewport.height - 2 * EDGE_GAP);
    const left =
      place.edge === 'left'
        ? point.x + size + PANEL_SPACING
        : point.x - PANEL_SPACING - besideWidth;
    const top = clamp(
      point.y + size / 2 - height / 2,
      EDGE_GAP,
      viewport.height - height - EDGE_GAP,
    );
    return { left, top, width: besideWidth, height };
  }
  const width = Math.min(PANEL_WIDTH, viewport.width - 2 * EDGE_GAP);
  const left = clamp(point.x + size / 2 - width / 2, EDGE_GAP, viewport.width - width - EDGE_GAP);
  const spaceAbove = point.y - PANEL_SPACING - EDGE_GAP;
  const spaceBelow = viewport.height - (point.y + size + PANEL_SPACING) - EDGE_GAP;
  if (spaceAbove >= spaceBelow) {
    const height = Math.min(PANEL_HEIGHT, spaceAbove);
    return { left, top: point.y - PANEL_SPACING - height, width, height };
  }
  const height = Math.min(PANEL_HEIGHT, spaceBelow);
  return { left, top: point.y + size + PANEL_SPACING, width, height };
}
