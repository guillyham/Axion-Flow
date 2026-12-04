// Where the floating assistant sits: snapped to an edge, stored per person, always on screen.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  BUBBLE_SIZE,
  DEFAULT_BUBBLE_PLACE,
  bubblePoint,
  followPointer,
  loadBubblePlace,
  moveWithKey,
  panelPlacement,
  saveBubblePlace,
  snapToNearestEdge,
} from './bubblePosition.js';

const viewport = { width: 1000, height: 800 };
const size = BUBBLE_SIZE;

// No jsdom here: a Map stands in for the browser's localStorage.
beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

test('the bubble is the size of the top-bar mark it docks into, not a big disc', () => {
  expect(BUBBLE_SIZE).toBe(32);
});

test('a drop snaps to the nearest edge of the window', () => {
  const place = snapToNearestEdge({ x: 960, y: 300 }, viewport, size);
  expect(place.edge).toBe('right');
  // It stays at the height it was dropped at.
  expect(bubblePoint(place, viewport, size).y).toBeCloseTo(300, 0);
  expect(snapToNearestEdge({ x: 10, y: 400 }, viewport, size).edge).toBe('left');
  expect(snapToNearestEdge({ x: 500, y: 2 }, viewport, size).edge).toBe('top');
  expect(snapToNearestEdge({ x: 500, y: 790 }, viewport, size).edge).toBe('bottom');
});

test('a place is drawn inside the window whatever its size, even after shrinking it', () => {
  const place = { edge: 'right' as const, along: 1 };
  expect(bubblePoint(place, viewport, size)).toEqual({ x: 1000 - size - 16, y: 800 - size - 16 });
  expect(bubblePoint(place, { width: 320, height: 200 }, size)).toEqual({
    x: 320 - size - 16,
    y: 200 - size - 16,
  });
  const point = bubblePoint({ edge: 'left', along: 0.5 }, { width: 40, height: 40 }, size);
  expect(point.x).toBeGreaterThanOrEqual(0);
  expect(point.y).toBeGreaterThanOrEqual(0);
});

test('each person keeps their own place; unreadable stored values fall back to the default', () => {
  saveBubblePlace('ana', { edge: 'left', along: 0.25 });
  expect(loadBubblePlace('ana')).toEqual({ edge: 'left', along: 0.25 });
  expect(loadBubblePlace('marcio')).toEqual(DEFAULT_BUBBLE_PLACE);
  localStorage.setItem('rr.assistant.place.marcio', '{"edge":"middle","along":9}');
  expect(loadBubblePlace('marcio')).toEqual(DEFAULT_BUBBLE_PLACE);
});

test('arrow keys move along the edge and jump to another edge', () => {
  const place = { edge: 'right' as const, along: 0.5 };
  expect(moveWithKey(place, 'ArrowUp')).toEqual({ edge: 'right', along: 0.45 });
  expect(moveWithKey(place, 'ArrowLeft')).toEqual({ edge: 'left', along: 0.5 });
  expect(moveWithKey({ edge: 'bottom', along: 0 }, 'ArrowLeft')).toEqual({
    edge: 'bottom',
    along: 0,
  });
  expect(moveWithKey({ edge: 'bottom', along: 0.3 }, 'ArrowUp')).toEqual({
    edge: 'top',
    along: 0.3,
  });
  expect(moveWithKey(place, 'Enter')).toBeNull();
});

test('the panel opens beside a side-edge button and above a bottom one, inside the window', () => {
  const right = { edge: 'right' as const, along: 1 };
  const beside = panelPlacement(right, bubblePoint(right, viewport, size), size, viewport);
  expect(beside.left + beside.width).toBeLessThanOrEqual(1000 - size - 16);
  expect(beside.top + beside.height).toBeLessThanOrEqual(800 - 16);
  const phone = { width: 375, height: 700 };
  const bottom = { edge: 'bottom' as const, along: 0.5 };
  const above = panelPlacement(bottom, bubblePoint(bottom, phone, size), size, phone);
  expect(above.left).toBeGreaterThanOrEqual(16);
  expect(above.left + above.width).toBeLessThanOrEqual(375 - 16);
  expect(above.top).toBeGreaterThanOrEqual(16);
  expect(above.top + above.height).toBeLessThanOrEqual(bubblePoint(bottom, phone, size).y);
});

test('a dragged bubble follows the pointer but never leaves the window', () => {
  const grabbedAt = { x: 10, y: 20 };
  expect(followPointer({ x: 300, y: 400 }, grabbedAt, viewport, size)).toEqual({ x: 290, y: 380 });
  expect(followPointer({ x: -50, y: 5000 }, grabbedAt, viewport, size)).toEqual({
    x: 0,
    y: viewport.height - size,
  });
});
