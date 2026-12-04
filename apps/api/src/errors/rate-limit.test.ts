// The in-memory rate limit behind the error reports.
import { RateLimiter } from './rate-limit.js';

function clockAt(start: number) {
  let now = start;
  return { now: () => new Date(now), advance: (ms: number) => (now += ms) };
}

test('allows up to the limit per key in one window, then refuses', () => {
  const clock = clockAt(0);
  const limiter = new RateLimiter(2, 60_000, clock.now);
  expect(limiter.tryTake('ana')).toBe(true);
  expect(limiter.tryTake('ana')).toBe(true);
  expect(limiter.tryTake('ana')).toBe(false);
  expect(limiter.tryTake('bruno')).toBe(true);
});

test('a new window starts every key again', () => {
  const clock = clockAt(0);
  const limiter = new RateLimiter(1, 60_000, clock.now);
  expect(limiter.tryTake('ana')).toBe(true);
  expect(limiter.tryTake('ana')).toBe(false);
  clock.advance(60_000);
  expect(limiter.tryTake('ana')).toBe(true);
});
