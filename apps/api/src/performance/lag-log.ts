// The lag log: one JSON line for each slow moment, to find out later what made the app lag.
//
// It is a file (RR_LAG_LOG_DIR, one a day) and not a table, so writing it costs the database
// nothing exactly when the database may be the slow part, and it outlives the container, whose own
// log is lost each time it is recreated. Days past `daysKept` are removed, and a day stops at
// `maxBytesPerDay`, so a bad day cannot fill the disk.
import { appendFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

export type LagEntry = { kind: string; [detail: string]: unknown };

export type LagLogOptions = {
  dir: string;
  now?: () => Date;
  daysKept?: number;
  maxBytesPerDay?: number;
  /** Told once when the folder cannot be written. */
  warn?: (error: unknown) => void;
};

const DAY_MS = 24 * 60 * 60_000;
const DAY_FILE = /^lag-(\d{4}-\d{2}-\d{2})\.jsonl$/;

export class LagLog {
  private readonly now: () => Date;
  private readonly daysKept: number;
  private readonly maxBytesPerDay: number;
  /** The writes still to finish, one after the other, so lines never mix. */
  private pending: Promise<void> = Promise.resolve();
  private day: string | null = null;
  private bytesToday = 0;
  private isFull = false;
  private hasWarned = false;

  constructor(private readonly options: LagLogOptions) {
    this.now = options.now ?? (() => new Date());
    this.daysKept = options.daysKept ?? 14;
    this.maxBytesPerDay = options.maxBytesPerDay ?? 5 * 1024 * 1024;
  }

  /** Adds a line. Returns at once and never throws: a log must not slow or break a request. */
  write(entry: LagEntry): void {
    const at = this.now();
    this.pending = this.pending
      .then(() => this.append(at, entry))
      .catch((error: unknown) => this.warnOnce(error));
  }

  /** Waits for what is still being written. */
  async close(): Promise<void> {
    await this.pending;
  }

  private async append(at: Date, entry: LagEntry): Promise<void> {
    const day = at.toISOString().slice(0, 10);
    if (day !== this.day) await this.startDay(day, at);
    if (this.isFull) return;

    let line = `${JSON.stringify({ at: at.toISOString(), ...entry })}\n`;
    if (this.bytesToday + Buffer.byteLength(line) > this.maxBytesPerDay) {
      this.isFull = true;
      line = `${JSON.stringify({ at: at.toISOString(), kind: 'log_full' })}\n`;
    }
    await appendFile(this.fileOf(day), line);
    this.bytesToday += Buffer.byteLength(line);
  }

  private async startDay(day: string, at: Date): Promise<void> {
    await mkdir(this.options.dir, { recursive: true });
    await this.removeOldDays(at);
    this.bytesToday = await fileSize(this.fileOf(day));
    this.isFull = false;
    this.day = day;
  }

  private async removeOldDays(at: Date): Promise<void> {
    const oldestKept = new Date(at.getTime() - (this.daysKept - 1) * DAY_MS)
      .toISOString()
      .slice(0, 10);
    for (const name of await readdir(this.options.dir)) {
      const day = DAY_FILE.exec(name)?.[1];
      if (day !== undefined && day < oldestKept) await rm(join(this.options.dir, name));
    }
  }

  private fileOf(day: string): string {
    return join(this.options.dir, `lag-${day}.jsonl`);
  }

  private warnOnce(error: unknown): void {
    if (this.hasWarned) return;
    this.hasWarned = true;
    this.options.warn?.(error);
  }
}

async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}
