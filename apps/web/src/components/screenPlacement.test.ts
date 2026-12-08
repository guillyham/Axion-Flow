import { describe, expect, it } from 'vitest';
import {
  overlapOf,
  placeList,
  placeListBelow,
  roomBelow,
  type ScreenBox,
} from './screenPlacement.js';

/** A 450×670 window less its 8 px margin, the size the owner saw the menus break at. */
const smallWindow: ScreenBox = { left: 8, top: 8, right: 442, bottom: 662 };

const button = (left: number, top: number, size = 28): ScreenBox => ({
  left,
  top,
  right: left + size,
  bottom: top + size,
});

describe('placeList', () => {
  it('opens under the button when the list fits there', () => {
    const placement = placeList(button(300, 100), { width: 220, height: 200 }, 'end', smallWindow);
    expect(placement.top).toBe(132);
    expect(placement.left).toBe(328 - 220);
  });

  it('opens over the button when only the room above fits it', () => {
    const placement = placeList(button(300, 500), { width: 220, height: 300 }, 'end', smallWindow);
    expect(placement.top).toBe(500 - 4 - 300);
  });

  it('a list opened over the button may be no taller than measured: it ends at the button (regression)', () => {
    // A Quem faz list measured at its 280-pixel style cap, its people longer than that (owner,
    // 2026-12-04): with the room above as its limit it grew down past the button and the window.
    const placement = placeList(button(300, 500), { width: 300, height: 280 }, 'end', smallWindow);
    expect(placement.top + placement.maxHeight).toBe(500 - 4);
  });

  it('never goes past the top of a short window: the column menu at 450×670 (regression)', () => {
    // The Backlog ⋯ near the top of the board, a menu taller than the room on either side.
    const placement = placeList(button(290, 190), { width: 240, height: 600 }, 'end', smallWindow);
    expect(placement.top).toBe(222);
    expect(placement.top + placement.maxHeight).toBe(662);
  });

  it('takes the room above, from the window top, when there is more of it', () => {
    const placement = placeList(button(290, 500), { width: 240, height: 600 }, 'end', smallWindow);
    expect(placement.top).toBe(8);
    expect(placement.maxHeight).toBe(500 - 4 - 8);
  });

  it('moves right to stay in the window when right-aligning would cross its left edge', () => {
    const placement = placeList(button(20, 100), { width: 220, height: 100 }, 'end', smallWindow);
    expect(placement.left).toBe(8);
  });

  it('moves left to stay in the window when left-aligning would cross its right edge', () => {
    const placement = placeList(
      button(400, 100),
      { width: 340, height: 100 },
      'start',
      smallWindow,
    );
    expect(placement.left).toBe(442 - 340);
  });

  it('is never wider than the window', () => {
    const narrow: ScreenBox = { left: 8, top: 8, right: 300, bottom: 600 };
    const placement = placeList(button(100, 100), { width: 340, height: 100 }, 'start', narrow);
    expect(placement.left).toBe(8);
    expect(placement.maxWidth).toBe(292);
  });

  it('centres the list under the button when asked to', () => {
    const placement = placeList(
      button(200, 100, 40),
      { width: 200, height: 100 },
      'center',
      smallWindow,
    );
    expect(placement.left).toBe(220 - 100);
  });

  it('keeps the gap it is given from the button', () => {
    const placement = placeList(
      button(300, 100),
      { width: 220, height: 100 },
      'end',
      smallWindow,
      0,
    );
    expect(placement.top).toBe(128);
  });
});

// Regression (owner report 2026-12-03): in Configurações do quadro › Criar em outro quadro, the
// ~100 task types opened upwards over the dialog's header. Inside a scrolling dialog body a list
// keeps to what is visible of that body, and opens downwards whenever a useful part of it fits.
describe('a list kept inside a scrolling area', () => {
  const dialogBody: ScreenBox = { left: 100, top: 160, right: 700, bottom: 760 };

  it('is the part of the area the window shows', () => {
    expect(overlapOf(dialogBody, smallWindow)).toEqual({
      left: 100,
      top: 160,
      right: 442,
      bottom: 662,
    });
  });

  it('never goes above the area, over the header', () => {
    const placement = placeList(button(120, 500), { width: 340, height: 420 }, 'start', dialogBody);
    expect(placement.top).toBeGreaterThanOrEqual(dialogBody.top);
  });

  it('opens downwards when enough of it fits there, scrolling inside', () => {
    const field = button(120, 420);
    const size = { width: 340, height: 420 };
    const placement = placeList(field, size, 'start', dialogBody, 4, 240);
    expect(placement.top).toBe(field.bottom + 4);
    expect(placement.top + placement.maxHeight).toBe(dialogBody.bottom);
  });

  it('opens upwards when too little of it fits below', () => {
    const field = button(120, 600);
    const placement = placeList(field, { width: 340, height: 420 }, 'start', dialogBody, 4, 240);
    expect(placement.top).toBeLessThan(field.top);
    expect(placement.top).toBeGreaterThanOrEqual(dialogBody.top);
  });
});

// Owner rule 2026-12-08: a select's list always opens below its field, never over it. Near the
// bottom of the screen Projeto opened upwards over the form.
describe('placeListBelow', () => {
  it('opens under the field even when only the room above would fit the list', () => {
    const field = button(120, 560);
    const placement = placeListBelow(field, { width: 340, height: 400 }, 'start', smallWindow);
    expect(placement.top).toBe(field.bottom + 4);
  });

  it('is as tall as the room below, so it scrolls inside', () => {
    const field = button(120, 560);
    const placement = placeListBelow(field, { width: 340, height: 400 }, 'start', smallWindow);
    expect(placement.top + placement.maxHeight).toBe(smallWindow.bottom);
  });

  it('lines up with the field and stays in the window sideways, as placeList does', () => {
    const placement = placeListBelow(
      button(400, 100),
      { width: 340, height: 100 },
      'start',
      smallWindow,
    );
    expect(placement.left).toBe(442 - 340);
  });
});

describe('roomBelow', () => {
  it('is the room between the field and the bottom of the area, less the gap', () => {
    expect(roomBelow(button(120, 560), smallWindow)).toBe(662 - 588 - 4);
  });
});
