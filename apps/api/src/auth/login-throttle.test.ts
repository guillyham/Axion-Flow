import { describe, expect, test } from 'vitest';
import { FailureThrottle, LoginThrottle, type FailurePolicy } from './login-throttle.js';

function testClock() {
  let time = Date.UTC(2026, 11, 7, 12);
  return {
    now: () => new Date(time),
    advance: (ms: number) => {
      time += ms;
    },
  };
}

const policy: FailurePolicy = {
  freeFailures: 3,
  firstPauseMs: 10_000,
  longestPauseMs: 40_000,
  forgetAfterMs: 60_000,
  maxTrackedKeys: 100,
};

describe('FailureThrottle', () => {
  test('allows the free failures, then pauses the key', () => {
    const clock = testClock();
    const throttle = new FailureThrottle(policy, clock.now);
    for (let failure = 0; failure < 2; failure++) {
      throttle.recordFailure('ana');
      expect(throttle.pauseLeftMs('ana')).toBe(0);
    }
    throttle.recordFailure('ana');
    expect(throttle.pauseLeftMs('ana')).toBe(10_000);
  });

  test('each failure after a pause doubles the next pause, up to the longest', () => {
    const clock = testClock();
    const throttle = new FailureThrottle(policy, clock.now);
    const pauses: number[] = [];
    for (let failure = 0; failure < 3; failure++) throttle.recordFailure('ana');
    for (let round = 0; round < 4; round++) {
      const pause = throttle.pauseLeftMs('ana');
      pauses.push(pause);
      clock.advance(pause);
      throttle.recordFailure('ana');
    }
    expect(pauses).toEqual([10_000, 20_000, 40_000, 40_000]);
  });

  test('the pause counts down with the clock', () => {
    const clock = testClock();
    const throttle = new FailureThrottle(policy, clock.now);
    for (let failure = 0; failure < 3; failure++) throttle.recordFailure('ana');
    clock.advance(4_000);
    expect(throttle.pauseLeftMs('ana')).toBe(6_000);
  });

  test('clearing a key starts its count over', () => {
    const clock = testClock();
    const throttle = new FailureThrottle(policy, clock.now);
    for (let failure = 0; failure < 3; failure++) throttle.recordFailure('ana');
    throttle.clear('ana');
    expect(throttle.pauseLeftMs('ana')).toBe(0);
    throttle.recordFailure('ana');
    expect(throttle.pauseLeftMs('ana')).toBe(0);
  });

  test('a key with no failures for a while is forgotten, counted from the end of its pause', () => {
    const clock = testClock();
    const throttle = new FailureThrottle(policy, clock.now);
    for (let failure = 0; failure < 3; failure++) throttle.recordFailure('ana');
    // The pause (10 s) plus the quiet time (60 s): the count starts over.
    clock.advance(10_000 + 60_000);
    throttle.recordFailure('ana');
    expect(throttle.pauseLeftMs('ana')).toBe(0);
    expect(throttle.trackedKeys).toBe(1);
  });

  test('keeps at most its limit of keys, dropping the oldest first', () => {
    const clock = testClock();
    const throttle = new FailureThrottle({ ...policy, maxTrackedKeys: 3 }, clock.now);
    for (const key of ['a', 'b', 'c', 'd']) throttle.recordFailure(key);
    expect(throttle.trackedKeys).toBe(3);
  });

  test('when full, forgotten keys go before any key still counted', () => {
    const clock = testClock();
    const throttle = new FailureThrottle({ ...policy, maxTrackedKeys: 2 }, clock.now);
    // 'paused' is the oldest key, but its pause (10 s) pushes back when it is forgotten.
    for (let failure = 0; failure < 3; failure++) throttle.recordFailure('paused');
    clock.advance(5_000);
    throttle.recordFailure('old');
    clock.advance(61_000);

    throttle.recordFailure('new');

    expect(throttle.trackedKeys).toBe(2);
    // 'paused' kept its count: one more failure pauses it again.
    throttle.recordFailure('paused');
    expect(throttle.pauseLeftMs('paused')).toBe(20_000);
  });
});

describe('LoginThrottle', () => {
  test('a pause on the username or on the address pauses the login', () => {
    const clock = testClock();
    const throttle = new LoginThrottle(clock.now);
    for (let failure = 0; failure < 5; failure++) {
      throttle.recordFailure({ username: 'ana', clientAddress: '203.0.113.1' });
    }
    expect(throttle.retryAfterSeconds({ username: 'ana', clientAddress: '203.0.113.9' })).toBe(30);
    expect(throttle.retryAfterSeconds({ username: 'bia', clientAddress: '203.0.113.1' })).toBe(0);
  });

  test('a success clears the username but not the address', () => {
    const clock = testClock();
    const throttle = new LoginThrottle(clock.now);
    for (let failure = 0; failure < 4; failure++) {
      throttle.recordFailure({ username: 'ana', clientAddress: '203.0.113.1' });
    }
    throttle.recordSuccess({ username: 'ana' });
    for (let failure = 0; failure < 4; failure++) {
      throttle.recordFailure({ username: 'ana', clientAddress: '203.0.113.1' });
    }
    expect(throttle.retryAfterSeconds({ username: 'ana', clientAddress: '203.0.113.2' })).toBe(0);
  });

  test('Retry-After is whole seconds, rounded up', () => {
    const clock = testClock();
    const throttle = new LoginThrottle(clock.now);
    for (let failure = 0; failure < 5; failure++) {
      throttle.recordFailure({ username: 'ana', clientAddress: '203.0.113.1' });
    }
    clock.advance(29_500);
    expect(throttle.retryAfterSeconds({ username: 'ana', clientAddress: '203.0.113.1' })).toBe(1);
  });
});
