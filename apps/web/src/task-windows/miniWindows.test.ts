import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SIZE,
  EDGE_GAP,
  MIN_SIZE,
  closeMiniWindow,
  fitWindows,
  keepInside,
  moveWithKeys,
  nextPlacement,
  openMiniWindow,
  raiseMiniWindow,
  resizeFrom,
  type MiniWindow,
} from './miniWindows.js';

const viewport = { width: 1280, height: 800 };
// Room for four more windows below the first, each 32px lower, before the bottom edge.
const firstPlace = {
  x: 1280 - DEFAULT_SIZE.width - EDGE_GAP,
  y: 800 - DEFAULT_SIZE.height - EDGE_GAP - 4 * 32,
};

function numbers(windows: MiniWindow[]): number[] {
  return windows.map((window) => window.number);
}

function openAll(taskNumbers: number[]): MiniWindow[] {
  return taskNumbers.reduce<MiniWindow[]>(
    (windows, number) => openMiniWindow(windows, number, viewport),
    [],
  );
}

describe('opening mini windows', () => {
  it('the first window opens at the right, high enough for four more below it', () => {
    const [window] = openMiniWindow([], 12, viewport);

    expect(window).toEqual({ number: 12, ...firstPlace, ...DEFAULT_SIZE });
  });

  it('each next window opens 32px down and left of the front one, so its title bar stays visible', () => {
    const windows = openAll([1, 2]);

    expect(windows[1]).toMatchObject({ x: firstPlace.x - 32, y: firstPlace.y + 32 });
  });

  it('the cascade wraps back to the first place when it would reach the bottom', () => {
    const small = { width: 600, height: 640 };
    const first = openMiniWindow([], 1, small);
    const second = openMiniWindow(first, 2, small);
    const third = openMiniWindow(second, 3, small);

    expect(third[2]).toMatchObject({ x: first[0]!.x, y: first[0]!.y });
  });

  it('opening a task that already has a window raises it instead of adding one', () => {
    const windows = openMiniWindow(openAll([1, 2]), 1, viewport);

    expect(numbers(windows)).toEqual([2, 1]);
  });

  it('a sixth window closes the least recently used', () => {
    const windows = openAll([1, 2, 3, 4, 5, 6]);

    expect(numbers(windows)).toEqual([2, 3, 4, 5, 6]);
  });
});

describe('stacking', () => {
  it("raising moves a window to the front without changing the others' order", () => {
    expect(numbers(raiseMiniWindow(openAll([1, 2, 3]), 1))).toEqual([2, 3, 1]);
  });

  it('closing removes only that window', () => {
    expect(numbers(closeMiniWindow(openAll([1, 2, 3]), 2))).toEqual([1, 3]);
  });
});

describe('keeping windows on screen', () => {
  it('keepInside pulls a window dragged past the right edge back inside', () => {
    const rect = keepInside({ x: 1200, y: 100, width: 480, height: 560 }, viewport);

    expect(rect).toEqual({ x: 1280 - 480 - EDGE_GAP, y: 100, width: 480, height: 560 });
  });

  it('a window larger than a small viewport shrinks to fit, never below the minimum', () => {
    const fitted = keepInside({ x: 0, y: 0, width: 900, height: 900 }, { width: 600, height: 500 });
    const tiny = keepInside({ x: 0, y: 0, width: 900, height: 900 }, { width: 300, height: 200 });

    expect(fitted).toEqual({ x: EDGE_GAP, y: EDGE_GAP, width: 568, height: 468 });
    expect(tiny).toMatchObject({ width: MIN_SIZE.width, height: MIN_SIZE.height });
  });

  it('fitWindows keeps every window inside after the browser window shrinks', () => {
    const windows = fitWindows(openAll([1, 2]), { width: 700, height: 650 });

    for (const window of windows) {
      expect(window.x + window.width).toBeLessThanOrEqual(700 - EDGE_GAP);
      expect(window.y + window.height).toBeLessThanOrEqual(650 - EDGE_GAP);
    }
  });

  it('nextPlacement starts at the first place when nothing is open', () => {
    expect(nextPlacement([], viewport)).toEqual({ ...firstPlace, ...DEFAULT_SIZE });
  });
});

describe('moving with the keyboard', () => {
  const rect = { x: 100, y: 100, width: 480, height: 560 };

  it('ArrowRight moves 16px', () => {
    expect(moveWithKeys(rect, 'ArrowRight', false, viewport)).toEqual({ ...rect, x: 116 });
  });

  it('Shift+ArrowDown makes it 16px taller', () => {
    expect(moveWithKeys(rect, 'ArrowDown', true, viewport)).toEqual({ ...rect, height: 576 });
  });

  it('Enter is ignored', () => {
    expect(moveWithKeys(rect, 'Enter', false, viewport)).toBeNull();
  });
});

describe('resizing from an edge or corner', () => {
  const start = { x: 200, y: 100, width: 480, height: 560 };

  it('dragging the right edge out makes the window wider and keeps its left side', () => {
    expect(resizeFrom(start, 'e', 40, 0, viewport)).toEqual({ ...start, width: 520 });
  });

  it('dragging the top-left corner moves that corner and keeps the bottom-right one', () => {
    expect(resizeFrom(start, 'nw', -50, -30, viewport)).toEqual({
      x: 150,
      y: 70,
      width: 530,
      height: 590,
    });
  });

  it('a window never gets smaller than the minimum, whichever edge is dragged', () => {
    const rect = resizeFrom(start, 'w', 400, 0, viewport);

    expect(rect).toEqual({ ...start, x: 200 + 480 - MIN_SIZE.width, width: MIN_SIZE.width });
  });

  it('an edge stops at the gap from the browser window', () => {
    expect(resizeFrom(start, 's', 0, 900, viewport).height).toBe(800 - EDGE_GAP - 100);
  });
});
