// A small in-memory rate limit: at most `limit` takes per key in each window of the clock. Used so
// a loop of errors in one browser cannot flood the error registry. Memory is enough for a flood
// guard: a restart forgets the counts, and each API process (if there were several) counts alone.

export class RateLimiter {
  private window = -1;
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => Date,
  ) {}

  /** Counts one take for `key`; false (and nothing counted) when its limit for now is reached. */
  tryTake(key: string): boolean {
    const window = Math.floor(this.now().getTime() / this.windowMs);
    // A new window forgets every key at once, so the map never grows past one window's keys.
    if (window !== this.window) {
      this.window = window;
      this.counts.clear();
    }
    const count = this.counts.get(key) ?? 0;
    if (count >= this.limit) return false;
    this.counts.set(key, count + 1);
    return true;
  }
}
