import { expect, test } from 'vitest';
import { createServerReader, heldBackMsOf, pressureOf } from './server-reading.js';

test('the time a CPU limit held the container back comes from its cgroup', () => {
  expect(heldBackMsOf('usage_usec 99\nnr_throttled 245\nthrottled_usec 43144473\n')).toBe(43144);
  expect(heldBackMsOf('usage_usec 99\n')).toBeNull();
});

test('the machine’s CPU pressure is the 10-second average', () => {
  expect(pressureOf('some avg10=3.02 avg60=3.33 avg300=3.39 total=8\n')).toBe(3.02);
  expect(pressureOf('')).toBeNull();
});

test('a reading counts the database connections in use and the queries waiting for one', async () => {
  const pool = { waitingCount: 3, totalCount: 8, idleCount: 2 };
  const reader = createServerReader(pool as never);
  try {
    expect(await reader.read()).toMatchObject({ poolWaiting: 3, poolBusy: 6 });
  } finally {
    reader.stop();
  }
});
