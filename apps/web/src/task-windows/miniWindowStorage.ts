// Each person's open mini task windows, kept in this browser so they come back after a reload
// (design: docs/superpowers/specs/2026-12-03-mini-task-windows-design.md). A stored value from an
// older build or edited by hand is cleaned up on the way in, never trusted. Also whether the
// person collapsed the windows' side panel (one choice for all their mini windows).
import { readStorage, writeStorage } from '../browserStorage.js';
import { MAX_WINDOWS, type MiniWindow } from './miniWindows.js';

function storageKey(userId: string): string {
  return `rr.miniWindows.${userId}`;
}

function isPlace(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isSize(value: unknown): value is number {
  return isPlace(value) && value > 0;
}

function isMiniWindow(value: unknown): value is MiniWindow {
  if (typeof value !== 'object' || value === null) return false;
  const { number, x, y, width, height } = value as Record<string, unknown>;
  const isTaskNumber = typeof number === 'number' && Number.isSafeInteger(number) && number > 0;
  return isTaskNumber && isPlace(x) && isPlace(y) && isSize(width) && isSize(height);
}

/** Only the window fields, the last entry of a task stored twice, and at most the newest five. */
function cleanUp(stored: unknown): MiniWindow[] {
  if (!Array.isArray(stored)) return [];
  let windows: MiniWindow[] = [];
  for (const entry of stored) {
    if (!isMiniWindow(entry)) continue;
    const { number, x, y, width, height } = entry;
    const earlierOthers = windows.filter((window) => window.number !== number);
    windows = [...earlierOthers, { number, x, y, width, height }];
  }
  return windows.slice(Math.max(0, windows.length - MAX_WINDOWS));
}

export function loadMiniWindows(userId: string): MiniWindow[] {
  try {
    return cleanUp(JSON.parse(readStorage(storageKey(userId)) ?? 'null'));
  } catch {
    return [];
  }
}

export function saveMiniWindows(userId: string, windows: MiniWindow[]): void {
  writeStorage(storageKey(userId), JSON.stringify(windows));
}

function sidePanelKey(userId: string): string {
  return `rr.miniWindows.sidePanelCollapsed.${userId}`;
}

/** True only when the person collapsed the side panel; anything else shows it. */
export function loadSidePanelCollapsed(userId: string): boolean {
  return readStorage(sidePanelKey(userId)) === 'true';
}

export function saveSidePanelCollapsed(userId: string, isCollapsed: boolean): void {
  writeStorage(sidePanelKey(userId), String(isCollapsed));
}
