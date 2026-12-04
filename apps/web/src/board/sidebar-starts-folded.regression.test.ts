// Regression (owner report, 2026-12-03): in a 450 px window the open filter sidebar took most of
// the board. In a narrow window it now floats over the board, so the board starts with it folded.
import { describe, expect, it } from 'vitest';
import { FLOATING_SIDEBAR_WIDTH, sidebarStartsOpen } from './useBoardFilters.js';

describe('sidebarStartsOpen', () => {
  it('starts folded in a narrow window, even when it was left open', () => {
    expect(sidebarStartsOpen('open', 450)).toBe(false);
    expect(sidebarStartsOpen(null, FLOATING_SIDEBAR_WIDTH)).toBe(false);
  });

  it('starts as it was left in a wider window, open unless folded', () => {
    expect(sidebarStartsOpen(null, 1366)).toBe(true);
    expect(sidebarStartsOpen('open', 1024)).toBe(true);
    expect(sidebarStartsOpen('closed', 1920)).toBe(false);
  });
});
