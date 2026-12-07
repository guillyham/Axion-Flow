// Runs at most a fixed number of async tasks at once; the others wait in line, in order. Used to
// cap the argon2 password hashes in flight (passwords.ts), so a flood of logins cannot keep every
// core busy and leave nothing for the rest of the app.

/** Thrown by `run(…, { refuseWhenBusy: true })` when the waiting room is full. */
export class ConcurrencyLimitBusyError extends Error {
  override readonly name = 'ConcurrencyLimitBusyError';
  constructor() {
    super('Too many tasks are waiting');
  }
}

export class ConcurrencyLimit {
  private runningCount = 0;
  private readonly queue: (() => void)[] = [];
  private readonly maxRunning: number;
  private readonly maxWaiting: number;

  constructor(options: { maxRunning: number; maxWaiting: number }) {
    this.maxRunning = options.maxRunning;
    this.maxWaiting = options.maxWaiting;
  }

  /** How many tasks are running now. */
  get running(): number {
    return this.runningCount;
  }

  /** How many tasks wait for a free place. */
  get waiting(): number {
    return this.queue.length;
  }

  /**
   * Runs `task` once a place is free. With `refuseWhenBusy`, a full waiting room refuses the task
   * at once (ConcurrencyLimitBusyError) instead of making it wait: for work a caller can ask the
   * client to retry, such as a login. Without it the task always waits its turn.
   */
  async run<T>(task: () => Promise<T>, options: { refuseWhenBusy?: boolean } = {}): Promise<T> {
    if (this.runningCount >= this.maxRunning) {
      if (options.refuseWhenBusy && this.queue.length >= this.maxWaiting) {
        throw new ConcurrencyLimitBusyError();
      }
      await new Promise<void>((resolve) => this.queue.push(resolve));
    } else {
      this.runningCount += 1;
    }
    try {
      return await task();
    } finally {
      this.handOverPlace();
    }
  }

  /** Gives the finished task's place straight to the next in line, or frees it. */
  private handOverPlace(): void {
    const next = this.queue.shift();
    if (next) {
      next();
      return;
    }
    this.runningCount -= 1;
  }
}
