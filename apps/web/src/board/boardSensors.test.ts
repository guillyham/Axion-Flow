// @vitest-environment happy-dom
import type { PointerEvent, TouchEvent } from 'react';
import { expect, it, vi } from 'vitest';
import { FingerSensor, MouseOrPenSensor } from './boardSensors.js';

/** A press on `target` as the draggable `card` hears it. */
function pressWith(pointerType: string, target?: Element, card?: Element): PointerEvent {
  const currentTarget = card ?? document.createElement('article');
  return {
    nativeEvent: { pointerType, isPrimary: true, button: 0 },
    target: target ?? currentTarget,
    currentTarget,
  } as unknown as PointerEvent;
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

// Bug 2026-12-16: selecting the title in "Criar a partir desta" dragged the card it was opened from.
it('a press in a dialog opened from the card does not drag the card, by mouse or finger', () => {
  const card = document.createElement('article');
  card.innerHTML = '<p>cartão</p><dialog><input /></dialog>';
  const onActivation = vi.fn();
  const touch = { nativeEvent: { touches: [{}] }, target: card.querySelector('input') };

  const byMouse = press!.handler(pressWith('mouse', card.querySelector('input')!, card), {
    onActivation,
  });
  const byFinger = FingerSensor.activators[0]!.handler(
    { ...touch, currentTarget: card } as unknown as TouchEvent,
    { onActivation },
  );

  expect(byMouse).toBe(false);
  expect(byFinger).toBe(false);
  expect(onActivation).not.toHaveBeenCalled();
  expect(press!.handler(pressWith('mouse', card.querySelector('p')!, card), {})).toBe(true);
});

it('a list drawn elsewhere by a dialog of the card does not drag the card either', () => {
  const card = document.createElement('article');
  const list = document.createElement('ul');

  expect(press!.handler(pressWith('mouse', list, card), {})).toBe(false);
});
