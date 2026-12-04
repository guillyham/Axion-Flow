// Temporary folders for tests and dev scripts (never imported by production code).
//
// The rule: anything temporary is deleted after use. Every temporary folder of ours is made
// here, so it always has a way out (removeTempDir, withTempDir, or the vitest helpers in
// temp-dirs-vitest.ts), and is named `rr-<purpose>-p<pid>-<random>`: the pid is the process that
// owns it. A run that crashed, timed out or was killed hard still leaves its folder behind, so
// every test run starts with sweepStaleTempDirs(), which removes the folders whose owner is gone.
// Several sessions run tests on one machine at the same time, so the sweep never touches a
// folder whose owner is still running (unless it is a day old: its pid was reused).
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProcessRunning } from './machine-lock.js';

export type TempDirOptions = {
  /** Where to make the folder: the system temporary folder by default. */
  parent?: string;
};

const PREFIX = 'rr-';
// `rr-<purpose>-p<pid>-<6 random characters from mkdtemp>`.
const OWNED_NAME = /^rr-[a-z0-9-]+-p(\d+)-[A-Za-z0-9]{6}$/;

const HOUR_MS = 60 * 60 * 1000;
/** A folder with no owner in its name (made before owners were recorded). */
const UNOWNED_STALE_AFTER_MS = 6 * HOUR_MS;
/** No test run lasts a day: a folder that old with a "live" owner has a reused pid. */
const OWNED_STALE_AFTER_MS = 24 * HOUR_MS;

// On Windows a folder cannot be deleted while a file in it is open, and a test's PostgreSQL lets
// go of its files a moment after it exits. Node's rm retries EBUSY, EPERM and ENOTEMPTY with these.
const REMOVAL = { recursive: true, force: true, maxRetries: 50, retryDelay: 100 } as const;

function namePrefix(purpose: string, options: TempDirOptions): string {
  return join(options.parent ?? tmpdir(), `${PREFIX}${purpose}-p${process.pid}-`);
}

/** A new, empty temporary folder owned by this process. The caller must remove it. */
export function makeTempDir(purpose: string, options: TempDirOptions = {}): Promise<string> {
  return mkdtemp(namePrefix(purpose, options));
}

/** makeTempDir, for code that cannot wait. */
export function makeTempDirSync(purpose: string, options: TempDirOptions = {}): string {
  return mkdtempSync(namePrefix(purpose, options));
}

/** Deletes a temporary folder and everything in it; nothing happens if it is already gone. */
export async function removeTempDir(path: string): Promise<void> {
  await rm(path, REMOVAL);
}

/** removeTempDir, for exit handlers, which cannot wait. */
export function removeTempDirSync(path: string): void {
  rmSync(path, REMOVAL);
}

/** Runs `use` with a new temporary folder, and removes the folder however `use` ends. */
export async function withTempDir<T>(
  purpose: string,
  use: (path: string) => Promise<T>,
  options: TempDirOptions = {},
): Promise<T> {
  const path = await makeTempDir(purpose, options);
  try {
    return await use(path);
  } finally {
    await removeTempDir(path);
  }
}

/** The pid in a folder name made by makeTempDir, if it has one. */
export function ownerPidOf(name: string): number | undefined {
  const match = OWNED_NAME.exec(name);
  return match ? Number(match[1]) : undefined;
}

function isStale(name: string, ageMs: number): boolean {
  const owner = ownerPidOf(name);
  if (owner === undefined) return ageMs > UNOWNED_STALE_AFTER_MS;
  if (!isProcessRunning(owner)) return true;
  return ageMs > OWNED_STALE_AFTER_MS;
}

/** How long ago the entry last changed, or undefined if it is already gone. */
async function ageOf(path: string): Promise<number | undefined> {
  try {
    return Date.now() - (await stat(path)).mtimeMs;
  } catch {
    return undefined;
  }
}

/**
 * Removes our own temporary folders (`rr-*`) left behind by runs that ended without cleaning up:
 * those whose owner process is gone, and those with no owner that are a few hours old. Returns
 * the names it removed. A folder that cannot be removed (still in use) is left for next time.
 */
export async function sweepStaleTempDirs(options: TempDirOptions = {}): Promise<string[]> {
  const parent = options.parent ?? tmpdir();
  const removed: string[] = [];
  for (const name of await readdir(parent)) {
    if (!name.startsWith(PREFIX)) continue;
    const path = join(parent, name);
    const ageMs = await ageOf(path);
    if (ageMs === undefined || !isStale(name, ageMs)) continue;
    try {
      await removeTempDir(path);
      removed.push(name);
    } catch {
      // Still held by something; the next run tries again.
    }
  }
  return removed;
}
