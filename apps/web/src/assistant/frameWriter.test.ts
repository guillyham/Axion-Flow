// Dragging writes the bubble's place at most once per animation frame, whatever the pointer rate.
import { expect, test } from 'vitest';
import { createFrameWriter } from './frameWriter.js';

function fakeFrames() {
  const waiting: (() => void)[] = [];
  return {
    schedule: (callback: () => void) => waiting.push(callback),
    cancel: (id: number) => {
      waiting[id - 1] = () => {};
    },
    runFrame: () => waiting.splice(0).forEach((callback) => callback()),
  };
}

test('many pointer moves in one frame make one write, with the latest point', () => {
  const frames = fakeFrames();
  const written: number[] = [];
  const writer = createFrameWriter((value: number) => written.push(value), frames);

  for (let move = 1; move <= 20; move++) writer.push(move);
  expect(written).toEqual([]);
  frames.runFrame();

  expect(written).toEqual([20]);
});

test('a move after a frame waits for the next frame', () => {
  const frames = fakeFrames();
  const written: number[] = [];
  const writer = createFrameWriter((value: number) => written.push(value), frames);

  writer.push(1);
  frames.runFrame();
  writer.push(2);
  writer.push(3);
  frames.runFrame();

  expect(written).toEqual([1, 3]);
});

test('cancelling drops the move still waiting for its frame', () => {
  const frames = fakeFrames();
  const written: number[] = [];
  const writer = createFrameWriter((value: number) => written.push(value), frames);

  writer.push(1);
  writer.cancel();
  frames.runFrame();

  expect(written).toEqual([]);
});
