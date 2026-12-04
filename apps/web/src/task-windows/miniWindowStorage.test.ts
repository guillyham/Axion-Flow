// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { MiniWindow } from './miniWindows.js';
import {
  loadMiniWindows,
  loadSidePanelCollapsed,
  saveMiniWindows,
  saveSidePanelCollapsed,
} from './miniWindowStorage.js';

function savedWindow(number: number, change: Partial<MiniWindow> = {}): MiniWindow {
  return { number, x: 20, y: 30, width: 480, height: 560, ...change };
}

function store(userId: string, value: unknown): void {
  localStorage.setItem(`rr.miniWindows.${userId}`, JSON.stringify(value));
}

describe('remembering mini windows', () => {
  beforeEach(() => localStorage.clear());

  it('gives back the windows that were saved, in order', () => {
    const saved = [savedWindow(1), savedWindow(2, { x: 300 })];

    saveMiniWindows('ana', saved);

    expect(loadMiniWindows('ana')).toEqual(saved);
  });

  it('starts with no windows when nothing was saved', () => {
    expect(loadMiniWindows('ana')).toEqual([]);
  });

  it('starts with no windows when the stored value is not JSON', () => {
    localStorage.setItem('rr.miniWindows.ana', '{not json');

    expect(loadMiniWindows('ana')).toEqual([]);
  });

  it('drops entries that are not windows', () => {
    store('ana', [
      savedWindow(1),
      savedWindow(0),
      savedWindow(2.5),
      savedWindow(3, { width: -1 }),
      savedWindow(4, { x: Number.NaN }),
      { ...savedWindow(5), height: '560' },
      null,
      'six',
    ]);

    expect(loadMiniWindows('ana')).toEqual([savedWindow(1)]);
  });

  it('keeps the last entry of a task stored twice', () => {
    store('ana', [savedWindow(1, { x: 1 }), savedWindow(2), savedWindow(1, { x: 99 })]);

    expect(loadMiniWindows('ana')).toEqual([savedWindow(2), savedWindow(1, { x: 99 })]);
  });

  it('keeps only the five most recent windows', () => {
    store(
      'ana',
      [1, 2, 3, 4, 5, 6, 7].map((number) => savedWindow(number)),
    );

    expect(loadMiniWindows('ana').map((saved) => saved.number)).toEqual([3, 4, 5, 6, 7]);
  });

  it("does not read another person's windows", () => {
    saveMiniWindows('bruno', [savedWindow(1)]);

    expect(loadMiniWindows('ana')).toEqual([]);
  });
});

describe('remembering whether the side panel is collapsed', () => {
  beforeEach(() => localStorage.clear());

  it('shows the side panel until the person collapses it', () => {
    expect(loadSidePanelCollapsed('ana')).toBe(false);
  });

  it('gives back the choice that was saved', () => {
    saveSidePanelCollapsed('ana', true);
    expect(loadSidePanelCollapsed('ana')).toBe(true);

    saveSidePanelCollapsed('ana', false);
    expect(loadSidePanelCollapsed('ana')).toBe(false);
  });

  it('shows the side panel when the stored value is anything else', () => {
    localStorage.setItem('rr.miniWindows.sidePanelCollapsed.ana', 'yes');
    expect(loadSidePanelCollapsed('ana')).toBe(false);
  });

  it("does not read another person's choice", () => {
    saveSidePanelCollapsed('bruno', true);
    expect(loadSidePanelCollapsed('ana')).toBe(false);
  });
});
