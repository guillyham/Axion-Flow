// @vitest-environment happy-dom
// Eu's rows slide to their new place when the order changes (a play puts its task first), but
// not after a drag, which already moved them, and not for people who asked for less motion.
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { useRowMoves } from './useRowMoves.js';

const ROW_HEIGHT = 40;
let container: HTMLDivElement;
let root: Root;
let animated: { number: number; keyframes: Keyframe[] }[];
let afterDragRef: { current: boolean };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  animated = [];
  // Rows stack one under the other, as in the list: a row's top is its index times its height.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const rows = [...(this.parentElement?.children ?? [])];
    const top = this.dataset.taskNumber === undefined ? 0 : rows.indexOf(this) * ROW_HEIGHT;
    return { top } as DOMRect;
  });
  HTMLElement.prototype.animate = function (this: HTMLElement, keyframes: Keyframe[]) {
    animated.push({ number: Number(this.dataset.taskNumber), keyframes });
    return {} as Animation;
  } as unknown as HTMLElement['animate'];
  lessMotion(false);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function lessMotion(isAsked: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: isAsked && query.includes('reduce'),
  })) as typeof window.matchMedia;
}

function Rows({ order }: { order: number[] }) {
  const listRef = useRef<HTMLDivElement>(null);
  const afterDrag = useRef(false);
  afterDragRef = afterDrag;
  useRowMoves(listRef, order, afterDrag);
  return (
    <div ref={listRef}>
      {order.map((number) => (
        <div key={number} data-task-number={number} />
      ))}
    </div>
  );
}

function show(order: number[]) {
  act(() => root.render(<Rows order={order} />));
}

test('a play that puts task 5 first slides it up and the others down one row', () => {
  show([1, 2, 3, 4, 5]);

  show([5, 1, 2, 3, 4]);

  const moves = new Map(animated.map((move) => [move.number, move.keyframes[0]!.transform]));
  expect(moves.get(5)).toBe(`translateY(${4 * ROW_HEIGHT}px)`);
  expect(moves.get(1)).toBe(`translateY(${-ROW_HEIGHT}px)`);
  expect(moves.size).toBe(5);
});

test('nothing slides for someone who asked for less motion', () => {
  lessMotion(true);
  show([1, 2, 3, 4, 5]);

  show([5, 1, 2, 3, 4]);

  expect(animated).toEqual([]);
});

test('a drag is not animated a second time', () => {
  show([1, 2, 3]);

  afterDragRef.current = true;
  show([3, 1, 2]);
  expect(animated).toEqual([]);

  // The next change that is not a drag slides again.
  show([1, 2, 3]);
  expect(animated.length).toBeGreaterThan(0);
});
