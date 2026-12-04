import { POSITION_MAX_LENGTH, positionBetween } from './position.js';

/** A small seeded generator, so a failure can be reproduced. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const KEY = /^[0-9A-Za-z]+$/;

test('the first key, and keys before and after it', () => {
  const first = positionBetween(null, null);
  expect(first).toBe('a0');
  const after = positionBetween(first, null);
  const before = positionBetween(null, first);
  expect(before < first).toBe(true);
  expect(first < after).toBe(true);
  const between = positionBetween(first, after);
  expect(first < between && between < after).toBe(true);
});

test('appending a thousand keys keeps them short and in order', () => {
  let last: string | null = null;
  const keys: string[] = [];
  for (let i = 0; i < 1000; i++) {
    last = positionBetween(last, null);
    keys.push(last);
  }
  expect([...keys].sort()).toEqual(keys);
  expect(new Set(keys).size).toBe(keys.length);
  expect(Math.max(...keys.map((key) => key.length))).toBeLessThanOrEqual(4);
});

test('prepending a thousand keys keeps them short and in order', () => {
  let first: string | null = null;
  const keys: string[] = [];
  for (let i = 0; i < 1000; i++) {
    first = positionBetween(null, first);
    keys.unshift(first);
  }
  expect([...keys].sort()).toEqual(keys);
  expect(new Set(keys).size).toBe(keys.length);
  expect(Math.max(...keys.map((key) => key.length))).toBeLessThanOrEqual(4);
});

test('random insertions always land strictly between their neighbours', () => {
  const random = seeded(20261127);
  const keys: string[] = [];
  for (let i = 0; i < 3000; i++) {
    const at = Math.floor(random() * (keys.length + 1));
    const lower = keys[at - 1] ?? null;
    const upper = keys[at] ?? null;
    const key = positionBetween(lower, upper);
    expect(key).toMatch(KEY);
    expect(key.length).toBeLessThanOrEqual(POSITION_MAX_LENGTH);
    if (lower !== null) expect(lower < key).toBe(true);
    if (upper !== null) expect(key < upper).toBe(true);
    keys.splice(at, 0, key);
  }
  expect([...keys].sort()).toEqual(keys);
});

test('keys order byte by byte, like the utf8mb4_bin position columns', () => {
  const random = seeded(7);
  const keys: string[] = [];
  for (let i = 0; i < 500; i++) {
    const at = Math.floor(random() * (keys.length + 1));
    keys.splice(at, 0, positionBetween(keys[at - 1] ?? null, keys[at] ?? null));
  }
  const byBytes = [...keys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  expect(byBytes).toEqual(keys);
});

test('halving the same gap again and again still gives room', () => {
  const lower = positionBetween(null, null);
  let upper = positionBetween(lower, null);
  for (let i = 0; i < 200; i++) {
    const key = positionBetween(lower, upper);
    expect(lower < key && key < upper).toBe(true);
    upper = key;
  }
  expect(upper.length).toBeLessThanOrEqual(POSITION_MAX_LENGTH);
});

test('bad arguments are refused', () => {
  expect(() => positionBetween('a1', 'a0')).toThrow(/must sort before/);
  expect(() => positionBetween('a0', 'a0')).toThrow(/must sort before/);
  expect(() => positionBetween('a0!', null)).toThrow(/not a position key/);
  expect(() => positionBetween('', null)).toThrow(/not a position key/);
  expect(() => positionBetween('a00', null)).toThrow(/not a position key/);
  expect(() => positionBetween('b0', null)).toThrow(/not a position key/);
});
