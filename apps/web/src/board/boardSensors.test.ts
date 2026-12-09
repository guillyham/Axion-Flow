import type { PointerEvent } from 'react';
import { expect, it, vi } from 'vitest';
import { MouseOrPenSensor } from './boardSensors.js';

function pressWith(pointerType: string): PointerEvent {
  return { nativeEvent: { pointerType, isPrimary: true, button: 0 } } as unknown as PointerEvent;
}

const [press] = MouseOrPenSensor.activators;

it('a mouse or pen press can start a drag', () => {
  const onActivation = vi.fn();
  expect(press!.handler(pressWith('mouse'), { onActivation })).toBe(true);
  expect(press!.handler(pressWith('pen'), { onActivation })).toBe(true);
  expect(onActivation).toHaveBeenCalledTimes(2);
});

it('a finger is left to the touch sensor, which waits for a hold so the board still scrolls', () => {
  const onActivation = vi.fn();
  expect(press!.handler(pressWith('touch'), { onActivation })).toBe(false);
  expect(onActivation).not.toHaveBeenCalled();
});
