// Regression: in Ajustar horas the Etapa list of the first task showed only "Entregue" and
// "Abortado". The list opened upwards inside the scrolling task list, which cut off its top: the
// search box, the open-stages heading and the open stages. Lists that sit in a scrolling area are
// now fixed to the screen, so nothing around them can clip them, and open where there is room.
import { describe, expect, test } from 'vitest';
import { pickerPlacement } from './pickerPlacement.js';

const viewport = { width: 1280, height: 800 };
const button = (top: number) => ({ top, bottom: top + 36, left: 400, width: 160 });

describe('pickerPlacement', () => {
  test('is fixed to the screen, so a scrolling list around the button cannot clip it', () => {
    expect(pickerPlacement(button(100), viewport, 320).position).toBe('fixed');
  });

  test('opens under the button when there is room below', () => {
    expect(pickerPlacement(button(100), viewport, 320)).toMatchObject({
      top: 140,
      left: 400,
      minWidth: 160,
    });
  });

  test('opens above the button when there is no room below', () => {
    expect(pickerPlacement(button(600), viewport, 320)).toMatchObject({
      top: 'auto',
      bottom: 204,
      left: 400,
    });
  });
});
