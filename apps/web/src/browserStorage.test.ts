import { afterEach, expect, test, vi } from 'vitest';
import { readStorage, writeStorage } from './browserStorage.js';

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

test('a written value reads back', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });

  writeStorage('rr:test', 'tree');

  expect(readStorage('rr:test')).toBe('tree');
  expect(readStorage('rr:missing')).toBeNull();
});

test('blocked storage reads as nothing and drops writes quietly', () => {
  // Some browsers throw on the `localStorage` getter itself when storage is blocked.
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError');
    },
  });

  expect(() => writeStorage('rr:test', 'tree')).not.toThrow();
  expect(readStorage('rr:test')).toBeNull();
});
