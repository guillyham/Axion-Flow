// Slows down password guessing on POST /auth/login. Failed logins are counted per username and per
// client address; past a few free failures each key pauses, and every further failure doubles the
// pause up to a longest one. While a pause runs the login answers 429 with Retry-After and does not
// check the password (no argon2 cost). A successful login clears its username's count.
//
// In memory, like errors/rate-limit.ts: there is one API process, a restart forgets the counts,
// and the number of keys kept is bounded. That fixed-window limiter does not fit here: it cannot
// clear one key on success, grow the pause, or say how long is left.

export type FailurePolicy = {
  /** Failures allowed before the first pause. */
  freeFailures: number;
  /** The first pause; each failure after it doubles the next one. */
  firstPauseMs: number;
  /** The pause never grows past this. */
  longestPauseMs: number;
  /** A key with no failure for this long after its pause ends starts over. */
  forgetAfterMs: number;
  /** Keys kept at most; past it, forgotten keys go first, then the least recently failed. */
  maxTrackedKeys: number;
};

type FailureRecord = {
  failures: number;
  pausedUntil: number;
  lastFailureAt: number;
};

/** Failure counts and pauses for one kind of key (usernames, or client addresses). */
export class FailureThrottle {
  // Map order is the order of the last failure, so the first key is the least recently failed.
  private readonly records = new Map<string, FailureRecord>();

  constructor(
    private readonly policy: FailurePolicy,
    private readonly now: () => Date,
  ) {}

  get trackedKeys(): number {
    return this.records.size;
  }

  /** How long `key` must still wait, in milliseconds; 0 when it may try now. */
  pauseLeftMs(key: string): number {
    const record = this.liveRecord(key);
    if (!record) return 0;
    return Math.max(0, record.pausedUntil - this.now().getTime());
  }

  recordFailure(key: string): void {
    const time = this.now().getTime();
    const record = this.liveRecord(key) ?? { failures: 0, pausedUntil: 0, lastFailureAt: time };
    record.failures += 1;
    record.lastFailureAt = time;
    const pausesSoFar = record.failures - this.policy.freeFailures;
    if (pausesSoFar >= 0) record.pausedUntil = time + this.pauseLength(pausesSoFar);

    this.records.delete(key);
    this.makeRoom();
    this.records.set(key, record);
  }

  clear(key: string): void {
    this.records.delete(key);
  }

  /** The n-th pause (from 0): the first pause doubled n times, capped at the longest. */
  private pauseLength(pauseIndex: number): number {
    // Past 2^20 the cap has long been reached; stopping there keeps the number finite.
    const doubled = this.policy.firstPauseMs * 2 ** Math.min(pauseIndex, 20);
    return Math.min(doubled, this.policy.longestPauseMs);
  }

  private isForgotten(record: FailureRecord, time: number): boolean {
    const quietSince = Math.max(record.lastFailureAt, record.pausedUntil);
    return time >= quietSince + this.policy.forgetAfterMs;
  }

  /** The key's record, or undefined when it has none or it is forgotten (and then removed). */
  private liveRecord(key: string): FailureRecord | undefined {
    const record = this.records.get(key);
    if (!record) return undefined;
    if (!this.isForgotten(record, this.now().getTime())) return record;
    this.records.delete(key);
    return undefined;
  }

  /** Before adding a key to a full map: drop forgotten keys, then the least recently failed. */
  private makeRoom(): void {
    if (this.records.size < this.policy.maxTrackedKeys) return;
    const time = this.now().getTime();
    for (const [key, record] of this.records) {
      if (this.isForgotten(record, time)) this.records.delete(key);
    }
    while (this.records.size >= this.policy.maxTrackedKeys) {
      const oldestKey = this.records.keys().next().value;
      if (oldestKey === undefined) return;
      this.records.delete(oldestKey);
    }
  }
}

const MINUTE = 60_000;

/**
 * Per username: someone who mistypes a few times is never held up, while guessing one person's
 * password gets about four tries an hour once the pause reaches its longest (15 minutes).
 */
export const USERNAME_POLICY: FailurePolicy = {
  freeFailures: 5,
  firstPauseMs: 30_000,
  longestPauseMs: 15 * MINUTE,
  forgetAfterMs: 60 * MINUTE,
  maxTrackedKeys: 10_000,
};

/**
 * Per client address: more room, because a whole office can share one public address, but one
 * address trying many usernames still slows down the same way.
 */
export const CLIENT_ADDRESS_POLICY: FailurePolicy = {
  freeFailures: 30,
  firstPauseMs: 30_000,
  longestPauseMs: 15 * MINUTE,
  forgetAfterMs: 15 * MINUTE,
  maxTrackedKeys: 10_000,
};

export type LoginAttempt = { username: string; clientAddress: string };

/** The login's throttle: one count per username and one per client address. */
export class LoginThrottle {
  private readonly usernames: FailureThrottle;
  private readonly clientAddresses: FailureThrottle;

  constructor(now: () => Date) {
    this.usernames = new FailureThrottle(USERNAME_POLICY, now);
    this.clientAddresses = new FailureThrottle(CLIENT_ADDRESS_POLICY, now);
  }

  /** Whole seconds until this attempt may be checked (for Retry-After); 0 when it may be now. */
  retryAfterSeconds(attempt: LoginAttempt): number {
    const pauseMs = Math.max(
      this.usernames.pauseLeftMs(attempt.username),
      this.clientAddresses.pauseLeftMs(attempt.clientAddress),
    );
    return Math.ceil(pauseMs / 1000);
  }

  recordFailure(attempt: LoginAttempt): void {
    this.usernames.recordFailure(attempt.username);
    this.clientAddresses.recordFailure(attempt.clientAddress);
  }

  recordSuccess(attempt: Pick<LoginAttempt, 'username'>): void {
    this.usernames.clear(attempt.username);
  }
}
